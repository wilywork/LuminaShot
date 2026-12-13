use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::Path,
};

use zeroize::Zeroizing;

#[cfg(any(windows, target_os = "linux"))]
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};

#[cfg(target_os = "linux")]
#[path = "storage/linux.rs"]
mod linux;
#[cfg(target_os = "linux")]
pub(super) use linux::Vault;

pub(super) const MAX_HISTORY_FILE: usize = 64 * 1024 * 1024;

pub(super) fn read_bounded(path: &Path, limit: usize) -> io::Result<Option<Zeroizing<Vec<u8>>>> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    if !metadata.is_file() || metadata.len() > limit as u64 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid file"));
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "reparse point"));
        }
    }
    #[cfg(target_os = "linux")]
    let file = linux::open_read_only(path)?;
    #[cfg(not(target_os = "linux"))]
    let file = File::open(path)?;
    let mut bytes = Zeroizing::new(Vec::new());
    file.take(limit as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "file too large"));
    }
    Ok(Some(bytes))
}

pub(super) fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = path.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let mut file = tempfile::NamedTempFile::new_in(parent)?;
    file.write_all(bytes)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|error| error.error)?;
    #[cfg(target_os = "linux")]
    File::open(parent)?.sync_all()?;
    Ok(())
}

pub(super) fn remove_file(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(any(windows, target_os = "linux"))]
fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "invalid clipboard vault")
}

#[cfg(any(windows, target_os = "linux"))]
fn seal_payload(
    key: &[u8],
    nonce: [u8; NONCE_LEN],
    mut header: Vec<u8>,
    plaintext: &[u8],
) -> io::Result<Vec<u8>> {
    if plaintext.len() > MAX_HISTORY_FILE {
        return Err(invalid());
    }
    let cipher = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).map_err(|_| invalid())?);
    let mut payload = Zeroizing::new(Vec::with_capacity(plaintext.len() + AES_256_GCM.tag_len()));
    payload.extend_from_slice(plaintext);
    cipher
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(&header),
            &mut *payload,
        )
        .map_err(|_| invalid())?;
    header.extend_from_slice(&payload);
    Ok(header)
}

#[cfg(any(windows, target_os = "linux"))]
fn unseal_payload(
    key: &[u8],
    nonce: [u8; NONCE_LEN],
    header: &[u8],
    payload: &[u8],
) -> io::Result<Zeroizing<Vec<u8>>> {
    if !(AES_256_GCM.tag_len()..=MAX_HISTORY_FILE + AES_256_GCM.tag_len()).contains(&payload.len())
    {
        return Err(invalid());
    }
    let cipher = LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).map_err(|_| invalid())?);
    let mut payload = Zeroizing::new(payload.to_vec());
    let len = cipher
        .open_in_place(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(header),
            &mut payload,
        )
        .map_err(|_| invalid())?
        .len();
    payload.truncate(len);
    Ok(payload)
}

#[cfg(windows)]
mod windows {
    use super::*;
    use ::windows::{
        core::w,
        Win32::{
            Foundation::{LocalFree, HLOCAL},
            Security::Cryptography::{
                CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
            },
        },
    };
    use ring::rand::{SecureRandom, SystemRandom};
    use std::{
        fs::OpenOptions,
        os::windows::fs::{MetadataExt, OpenOptionsExt},
        path::PathBuf,
    };
    use zeroize::Zeroize;

    const MAGIC: &[u8] = b"LuminaShot clipboard vault\x01";
    const WRAPPED_KEY_LIMIT: usize = 4096;
    const MAX_VAULT_FILE: usize = MAX_HISTORY_FILE + WRAPPED_KEY_LIMIT + 128;

    pub(in crate::clipboard_history) struct Vault {
        path: PathBuf,
        _lock: File,
    }

    impl Vault {
        fn directory() -> Option<PathBuf> {
            std::env::var_os("LOCALAPPDATA")
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
                .map(|local| local.join("LuminaShot").join("clipboard"))
        }

        pub(in crate::clipboard_history) fn exists() -> bool {
            Self::directory().is_some_and(|dir| dir.join("history.v1").symlink_metadata().is_ok())
        }

        pub(in crate::clipboard_history) fn open() -> io::Result<Self> {
            Self::open_in(&Self::directory().ok_or(io::ErrorKind::NotFound)?)
        }

        pub(in crate::clipboard_history) fn open_in(dir: &Path) -> io::Result<Self> {
            fs::create_dir_all(dir)?;
            let metadata = fs::symlink_metadata(dir)?;
            if !metadata.is_dir() || metadata.file_attributes() & 0x400 != 0 {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let lock = OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(false)
                .share_mode(0)
                .custom_flags(0x0020_0000) // FILE_FLAG_OPEN_REPARSE_POINT
                .open(dir.join("vault.lock"))?;
            if lock.metadata()?.file_attributes() & 0x400 != 0 {
                return Err(io::ErrorKind::InvalidData.into());
            }
            Ok(Self {
                path: dir.join("history.v1"),
                _lock: lock,
            })
        }

        pub(in crate::clipboard_history) fn load(&self) -> io::Result<Option<Zeroizing<Vec<u8>>>> {
            read_bounded(&self.path, MAX_VAULT_FILE)?
                .map(|bytes| unseal(&bytes))
                .transpose()
        }

        pub(in crate::clipboard_history) fn save(&self, plaintext: &[u8]) -> io::Result<()> {
            atomic_write(&self.path, &seal(plaintext)?)
        }

        pub(in crate::clipboard_history) fn clear(&self) -> io::Result<()> {
            remove_file(&self.path)
        }
    }

    fn seal(plaintext: &[u8]) -> io::Result<Vec<u8>> {
        let random = SystemRandom::new();
        let mut key = Zeroizing::new([0_u8; 32]);
        let mut nonce = [0_u8; NONCE_LEN];
        random.fill(&mut *key).map_err(|_| io::ErrorKind::Other)?;
        random.fill(&mut nonce).map_err(|_| io::ErrorKind::Other)?;
        let wrapped = dpapi(&key[..], true)?;
        if wrapped.is_empty() || wrapped.len() > WRAPPED_KEY_LIMIT {
            return Err(invalid());
        }
        let mut header = MAGIC.to_vec();
        header.extend_from_slice(&(wrapped.len() as u32).to_le_bytes());
        header.extend_from_slice(&nonce);
        header.extend_from_slice(&wrapped);
        seal_payload(&key[..], nonce, header, plaintext)
    }

    fn unseal(bytes: &[u8]) -> io::Result<Zeroizing<Vec<u8>>> {
        let fields = bytes.strip_prefix(MAGIC).ok_or_else(invalid)?;
        let len = u32::from_le_bytes(
            fields
                .get(..4)
                .ok_or_else(invalid)?
                .try_into()
                .map_err(|_| invalid())?,
        ) as usize;
        if len == 0 || len > WRAPPED_KEY_LIMIT {
            return Err(invalid());
        }
        let nonce = fields
            .get(4..4 + NONCE_LEN)
            .ok_or_else(invalid)?
            .try_into()
            .map_err(|_| invalid())?;
        let key_end = 4 + NONCE_LEN + len;
        let wrapped = fields.get(4 + NONCE_LEN..key_end).ok_or_else(invalid)?;
        let payload = fields.get(key_end..).ok_or_else(invalid)?;
        let key = dpapi(wrapped, false)?;
        let header = &bytes[..MAGIC.len() + key_end];
        unseal_payload(&key, nonce, header, payload)
    }

    fn dpapi(input: &[u8], encrypt: bool) -> io::Result<Zeroizing<Vec<u8>>> {
        let blob = |bytes: &[u8]| CRYPT_INTEGER_BLOB {
            cbData: bytes.len() as u32,
            pbData: bytes.as_ptr().cast_mut(),
        };
        let input = blob(input);
        let entropy = blob(b"com.github.wilywork.luminashot/clipboard-vault/v1");
        let mut output = CRYPT_INTEGER_BLOB::default();
        // DPAPI allocates the output. The Rust-owned copy and the native buffer are wiped.
        unsafe {
            let result = if encrypt {
                CryptProtectData(
                    &input,
                    w!("LuminaShot Clipboard"),
                    Some(&entropy),
                    None,
                    None,
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output,
                )
            } else {
                CryptUnprotectData(
                    &input,
                    None,
                    Some(&entropy),
                    None,
                    None,
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut output,
                )
            };
            result.map_err(|_| invalid())?;
            if output.pbData.is_null() {
                return Err(invalid());
            }
            let native = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
            let bytes = Zeroizing::new(native.to_vec());
            native.zeroize();
            let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
            Ok(bytes)
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn vault_round_trip_and_tampering() {
            let plaintext = b"luminashot-private-clipboard-fixture";
            let sealed = seal(plaintext).unwrap();
            assert_eq!(&**unseal(&sealed).unwrap(), plaintext);
            assert_ne!(sealed, seal(plaintext).unwrap());
            assert!(!sealed
                .windows(plaintext.len())
                .any(|bytes| bytes == plaintext));
            for index in [0, MAGIC.len(), MAGIC.len() + 4, sealed.len() - 1] {
                let mut tampered = sealed.clone();
                tampered[index] ^= 1;
                assert!(unseal(&tampered).is_err());
            }
            assert!(unseal(&sealed[..sealed.len() - 1]).is_err());
        }

        #[test]
        fn vault_serializes_writers_and_replaces_existing_data() {
            let dir = tempfile::tempdir().unwrap();
            let vault = Vault::open_in(dir.path()).unwrap();
            assert!(Vault::open_in(dir.path()).is_err());
            vault.save(b"first").unwrap();
            vault.save(b"second").unwrap();
            drop(vault);
            let vault = Vault::open_in(dir.path()).unwrap();
            assert_eq!(&**vault.load().unwrap().unwrap(), b"second");
            vault.clear().unwrap();
            assert!(vault.load().unwrap().is_none());
        }
    }
}

#[cfg(windows)]
pub(super) use windows::Vault;
