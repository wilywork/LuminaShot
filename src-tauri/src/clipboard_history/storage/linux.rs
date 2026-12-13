use super::{
    atomic_write, invalid, read_bounded, remove_file, seal_payload, unseal_payload,
    MAX_HISTORY_FILE, NONCE_LEN,
};
use ring::{
    digest::{digest, SHA256},
    hkdf::{Salt, HKDF_SHA256},
    rand::{SecureRandom, SystemRandom},
};
use rustix::{
    fs::{flock, FlockOperation, OFlags},
    process::geteuid,
};
use secret_service::{Collection, EncryptionType, SecretService};
use std::{
    collections::HashMap,
    fs::{self, DirBuilder, File, OpenOptions},
    future::Future,
    io::{self, Read},
    os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::OnceLock,
    time::Duration,
};
use zeroize::Zeroizing;

const MAGIC: &[u8] = b"LuminaShot Linux clipboard vault\x01";
const MASTER_KEY_LEN: usize = 32;
const KEY_ID_LEN: usize = 16;
const SALT_LEN: usize = 32;
const HEADER_LEN: usize = MAGIC.len() + KEY_ID_LEN + SALT_LEN + NONCE_LEN;
const MAX_VAULT_FILE: usize = HEADER_LEN + MAX_HISTORY_FILE + 16;

pub(in crate::clipboard_history) struct Vault {
    path: PathBuf,
    keyring_id: String,
    _lock: File,
}

impl Vault {
    fn directory() -> Option<PathBuf> {
        let data_home = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .or_else(|| {
                let home = PathBuf::from(std::env::var_os("HOME")?);
                home.is_absolute()
                    .then(|| home.join(".local").join("share"))
            })?;
        Some(data_home.join("luminashot").join("clipboard"))
    }

    pub(in crate::clipboard_history) fn exists() -> bool {
        Self::directory().is_some_and(|dir| dir.join("history.v1").symlink_metadata().is_ok())
    }

    pub(in crate::clipboard_history) fn open() -> io::Result<Self> {
        Self::open_in(&Self::directory().ok_or(io::ErrorKind::NotFound)?)
    }

    fn open_in(dir: &Path) -> io::Result<Self> {
        DirBuilder::new().mode(0o700).recursive(true).create(dir)?;
        let metadata = fs::symlink_metadata(dir)?;
        if !metadata.is_dir()
            || metadata.uid() != geteuid().as_raw()
            || metadata.mode() & 0o077 != 0
        {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        let lock = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .custom_flags((OFlags::NOFOLLOW | OFlags::NONBLOCK).bits() as i32)
            .open(dir.join("vault.lock"))?;
        let metadata = lock.metadata()?;
        if !metadata.is_file() || metadata.uid() != geteuid().as_raw() || metadata.nlink() != 1 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        flock(&lock, FlockOperation::NonBlockingLockExclusive)?;

        let directory = dir.canonicalize()?;
        let profile = digest(&SHA256, directory.as_os_str().as_encoded_bytes());
        let keyring_id = profile
            .as_ref()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        Ok(Self {
            path: dir.join("history.v1"),
            keyring_id,
            _lock: lock,
        })
    }

    pub(in crate::clipboard_history) fn check_ready(&self) -> io::Result<()> {
        keyring_call(async {
            let service = connect_keyring().await?;
            persistent_collection(&service).await?;
            Ok(())
        })
    }

    pub(in crate::clipboard_history) fn load(&self) -> io::Result<Option<Zeroizing<Vec<u8>>>> {
        let Some(bytes) = read_bounded(&self.path, MAX_VAULT_FILE)? else {
            return Ok(None);
        };
        let header = Header::read(&bytes)?;
        let key = keyring_call(self.master_key(Some(header.key_id)))?;
        unseal(&bytes, &key).map(Some)
    }

    pub(in crate::clipboard_history) fn save(&self, plaintext: &[u8]) -> io::Result<()> {
        let existing_id = match open_read_only(&self.path) {
            Ok(mut file) => {
                let mut bytes = [0; HEADER_LEN];
                file.read_exact(&mut bytes)?;
                Some(Header::read(&bytes)?.key_id)
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error),
        };
        let key = keyring_call(self.master_key(existing_id))?;
        atomic_write(&self.path, &seal(plaintext, &key)?)
    }

    pub(in crate::clipboard_history) fn clear(&self) -> io::Result<()> {
        remove_file(&self.path)
    }

    async fn master_key(
        &self,
        existing_id: Option<[u8; KEY_ID_LEN]>,
    ) -> io::Result<Zeroizing<Vec<u8>>> {
        let service = connect_keyring().await?;
        let mut attributes = HashMap::from([
            ("application", "com.github.wilywork.luminashot"),
            ("purpose", "clipboard-vault-v1"),
        ]);
        if let Some(expected) = existing_id {
            // The vault identifies its key even if the path or default collection changed.
            let items = service
                .search_items(attributes)
                .await
                .map_err(|_| keyring_unavailable())?;
            let mut unavailable = !items.locked.is_empty();
            for item in items.unlocked {
                match item.get_secret().await {
                    Ok(secret) => {
                        let key = Zeroizing::new(secret);
                        if master_key_id(&key).is_ok_and(|key_id| key_id == expected) {
                            return Ok(key);
                        }
                    }
                    Err(_) => unavailable = true,
                }
            }
            return Err(if unavailable {
                keyring_unavailable()
            } else {
                invalid()
            });
        }

        let collection = persistent_collection(&service).await?;
        attributes.insert("profile", self.keyring_id.as_str());
        let items = collection
            .search_items(attributes.clone())
            .await
            .map_err(|_| keyring_unavailable())?;
        match items.first() {
            Some(item) => {
                if item.is_locked().await.map_err(|_| keyring_unavailable())? {
                    return Err(keyring_unavailable());
                }
                let key =
                    Zeroizing::new(item.get_secret().await.map_err(|_| keyring_unavailable())?);
                master_key_id(&key)?;
                Ok(key)
            }
            None => {
                let mut key = Zeroizing::new(vec![0; MASTER_KEY_LEN]);
                SystemRandom::new()
                    .fill(&mut key)
                    .map_err(|_| io::ErrorKind::Other)?;
                let item = collection
                    .create_item(
                        "LuminaShot — chave do histórico",
                        attributes,
                        &key,
                        false,
                        "application/octet-stream",
                    )
                    .await
                    .map_err(|_| keyring_unavailable())?;
                let saved =
                    Zeroizing::new(item.get_secret().await.map_err(|_| keyring_unavailable())?);
                if *saved != *key {
                    return Err(invalid());
                }
                Ok(key)
            }
        }
    }
}

pub(super) fn open_read_only(path: &Path) -> io::Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .custom_flags((OFlags::NOFOLLOW | OFlags::NONBLOCK).bits() as i32)
        .open(path)?;
    if !file.metadata()?.is_file() {
        return Err(invalid());
    }
    Ok(file)
}

fn keyring_unavailable() -> io::Error {
    io::Error::new(
        io::ErrorKind::NotConnected,
        "persistent Secret Service keyring unavailable",
    )
}

fn keyring_call<T>(future: impl Future<Output = io::Result<T>>) -> io::Result<T> {
    static KEYRING_RUNTIME: OnceLock<io::Result<tokio::runtime::Runtime>> = OnceLock::new();
    let runtime = KEYRING_RUNTIME
        .get_or_init(|| {
            tokio::runtime::Builder::new_multi_thread()
                .worker_threads(1)
                .thread_name("luminashot-keyring")
                .enable_all()
                .build()
        })
        .as_ref()
        .map_err(|_| keyring_unavailable())?;
    runtime.block_on(async {
        tokio::time::timeout(Duration::from_secs(3), future)
            .await
            .map_err(|_| keyring_unavailable())?
    })
}

async fn connect_keyring() -> io::Result<SecretService<'static>> {
    SecretService::connect(EncryptionType::Dh)
        .await
        .map_err(|_| keyring_unavailable())
}

async fn persistent_collection<'a>(service: &'a SecretService<'_>) -> io::Result<Collection<'a>> {
    let collection = service
        .get_default_collection()
        .await
        .map_err(|_| keyring_unavailable())?;
    // A session collection loses the only copy of the vault key at logout.
    match service.get_collection_by_alias("session").await {
        Ok(session) if session.collection_path == collection.collection_path => {
            return Err(keyring_unavailable())
        }
        Ok(_) | Err(secret_service::Error::NoResult) => {}
        Err(_) => return Err(keyring_unavailable()),
    }
    if collection
        .is_locked()
        .await
        .map_err(|_| keyring_unavailable())?
    {
        return Err(keyring_unavailable());
    }
    Ok(collection)
}

fn master_key_id(master_key: &[u8]) -> io::Result<[u8; KEY_ID_LEN]> {
    if master_key.len() != MASTER_KEY_LEN {
        return Err(invalid());
    }
    digest(&SHA256, master_key).as_ref()[..KEY_ID_LEN]
        .try_into()
        .map_err(|_| invalid())
}

struct Header {
    key_id: [u8; KEY_ID_LEN],
    salt: [u8; SALT_LEN],
    nonce: [u8; NONCE_LEN],
}

impl Header {
    fn read(bytes: &[u8]) -> io::Result<Self> {
        let fields = bytes
            .strip_prefix(MAGIC)
            .ok_or_else(invalid)?
            .get(..HEADER_LEN - MAGIC.len())
            .ok_or_else(invalid)?;
        let (key_id, rest) = fields.split_at(KEY_ID_LEN);
        let (salt, nonce) = rest.split_at(SALT_LEN);
        Ok(Self {
            key_id: key_id.try_into().map_err(|_| invalid())?,
            salt: salt.try_into().map_err(|_| invalid())?,
            nonce: nonce.try_into().map_err(|_| invalid())?,
        })
    }
}

fn snapshot_key(
    master_key: &[u8],
    salt: &[u8; SALT_LEN],
) -> io::Result<Zeroizing<[u8; MASTER_KEY_LEN]>> {
    let prk = Salt::new(HKDF_SHA256, salt).extract(master_key);
    let info: &[&[u8]] = &[b"com.github.wilywork.luminashot/clipboard-vault/linux/v1"];
    let mut key = Zeroizing::new([0; MASTER_KEY_LEN]);
    prk.expand(info, HKDF_SHA256)
        .and_then(|okm| okm.fill(&mut *key))
        .map_err(|_| invalid())?;
    Ok(key)
}

fn seal(plaintext: &[u8], master_key: &[u8]) -> io::Result<Vec<u8>> {
    let key_id = master_key_id(master_key)?;
    let random = SystemRandom::new();
    let mut salt = [0; SALT_LEN];
    let mut nonce = [0; NONCE_LEN];
    random.fill(&mut salt).map_err(|_| io::ErrorKind::Other)?;
    random.fill(&mut nonce).map_err(|_| io::ErrorKind::Other)?;
    let mut header = Vec::with_capacity(HEADER_LEN);
    header.extend_from_slice(MAGIC);
    header.extend_from_slice(&key_id);
    header.extend_from_slice(&salt);
    header.extend_from_slice(&nonce);
    seal_payload(
        &snapshot_key(master_key, &salt)?[..],
        nonce,
        header,
        plaintext,
    )
}

fn unseal(bytes: &[u8], master_key: &[u8]) -> io::Result<Zeroizing<Vec<u8>>> {
    let header = Header::read(bytes)?;
    if header.key_id != master_key_id(master_key)? {
        return Err(invalid());
    }
    let key = snapshot_key(master_key, &header.salt)?;
    unseal_payload(
        &key[..],
        header.nonce,
        &bytes[..HEADER_LEN],
        &bytes[HEADER_LEN..],
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    #[test]
    fn snapshots_authenticate_header_and_payload() {
        let text = b"example clipboard data";
        let key = [1; MASTER_KEY_LEN];
        let sealed = seal(text, &key).unwrap();
        assert_eq!(&**unseal(&sealed, &key).unwrap(), text);
        assert_ne!(sealed, seal(text, &key).unwrap());
        assert!(unseal(&sealed, &[2; MASTER_KEY_LEN]).is_err());
        assert!(!sealed.windows(text.len()).any(|bytes| bytes == text));
        for index in [
            0,
            MAGIC.len(),
            MAGIC.len() + KEY_ID_LEN,
            HEADER_LEN - 1,
            sealed.len() - 1,
        ] {
            let mut altered = sealed.clone();
            altered[index] ^= 1;
            assert!(unseal(&altered, &key).is_err());
        }
    }

    #[test]
    fn vault_lock_and_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault");
        let vault = Vault::open_in(&path).unwrap();
        assert_eq!(path.metadata().unwrap().mode() & 0o777, 0o700);
        assert!(Vault::open_in(&path).is_err());
        symlink(path.join("vault.lock"), &vault.path).unwrap();
        assert!(vault.load().is_err());
        fs::remove_file(&vault.path).unwrap();
        drop(vault);
        assert!(Vault::open_in(&path).is_ok());
    }

    #[test]
    #[ignore = "requires an isolated D-Bus session and a persistent unlocked keyring"]
    fn persistent_keyring_keeps_vault_readable_across_instances() {
        assert_eq!(
            std::env::var("LUMINASHOT_TEST_ISOLATED_KEYRING").as_deref(),
            Ok("1")
        );
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("vault");
        let vault = Vault::open_in(&path).unwrap();
        vault.check_ready().unwrap();
        assert!(vault.load().unwrap().is_none());
        let host_runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(1)
            .enable_all()
            .build()
            .unwrap();
        host_runtime.block_on(async move {
            tokio::task::spawn_blocking(move || vault.save(b"first"))
                .await
                .unwrap()
                .unwrap();
        });
        let vault = Vault::open_in(&path).unwrap();
        assert_eq!(&**vault.load().unwrap().unwrap(), b"first");
        keyring_call(async {
            let service = connect_keyring().await?;
            let collection = persistent_collection(&service).await?;
            collection
                .create_item(
                    "Duplicate test entry",
                    HashMap::from([
                        ("application", "com.github.wilywork.luminashot"),
                        ("purpose", "clipboard-vault-v1"),
                        ("profile", vault.keyring_id.as_str()),
                    ]),
                    &[2; MASTER_KEY_LEN],
                    false,
                    "application/octet-stream",
                )
                .await
                .map_err(|_| keyring_unavailable())?;
            Ok(())
        })
        .unwrap();
        drop(vault);
        let moved_path = dir.path().join("moved-vault");
        fs::rename(path, &moved_path).unwrap();
        let vault = Vault::open_in(&moved_path).unwrap();
        assert_eq!(&**vault.load().unwrap().unwrap(), b"first");
        vault.save(b"second").unwrap();
        assert_eq!(&**vault.load().unwrap().unwrap(), b"second");
        let before = fs::read(&vault.path).unwrap();
        keyring_call(async {
            let service = connect_keyring().await?;
            let collection = persistent_collection(&service).await?;
            collection.lock().await.map_err(|_| keyring_unavailable())
        })
        .unwrap();
        assert_eq!(
            vault.load().unwrap_err().kind(),
            io::ErrorKind::NotConnected
        );
        assert_eq!(
            vault.save(b"third").unwrap_err().kind(),
            io::ErrorKind::NotConnected
        );
        assert_eq!(fs::read(&vault.path).unwrap(), before);
        vault.clear().unwrap();
        assert!(vault.load().unwrap().is_none());
    }
}
