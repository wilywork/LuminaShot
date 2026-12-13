use std::{mem::size_of, thread, time::Duration};

use clipboard_win::{formats, raw, Clipboard};
use ring::rand::{SecureRandom, SystemRandom};
use windows::Win32::{
    Foundation::HGLOBAL,
    Graphics::Gdi::{BITMAPV5HEADER, BI_BITFIELDS},
    System::{DataExchange::GetClipboardSequenceNumber, Memory::GlobalSize},
};
use zeroize::{Zeroize, Zeroizing};

use super::{MAX_IMAGE_BYTES, MAX_IMAGE_PIXELS, MAX_TEXT_BYTES};

const EXCLUDE: &str = "ExcludeClipboardContentFromMonitorProcessing";
const HISTORY: &str = "CanIncludeInClipboardHistory";
const CLOUD: &str = "CanUploadToCloudClipboard";
const VIEWER_IGNORE: &str = "Clipboard Viewer Ignore";
const TRANSFER_ID: &str = "LuminaShotPrivateClipboardTransfer";

pub(super) fn sequence() -> u32 {
    unsafe { GetClipboardSequenceNumber() }
}

fn flag_is_excluded(name: &str) -> bool {
    let Some(format) = raw::register_format(name) else {
        return true;
    };
    let format = format.get();
    if !raw::is_format_avail(format) {
        return false;
    }
    let mut value = [0_u8; 4];
    raw::get(format, &mut value).ok() != Some(value.len()) || u32::from_le_bytes(value) != 1
}

pub(super) fn may_read(expected: u32) -> Option<bool> {
    let _clipboard = Clipboard::new().ok()?;
    if sequence() != expected {
        return None;
    }
    for name in [EXCLUDE, VIEWER_IGNORE] {
        if raw::is_format_avail(raw::register_format(name)?.get()) {
            return Some(false);
        }
    }
    if flag_is_excluded(HISTORY) || flag_is_excluded(CLOUD) {
        return Some(false);
    }
    if raw::is_format_avail(formats::CF_UNICODETEXT) {
        return Some(format_size(formats::CF_UNICODETEXT)? <= 2 * MAX_TEXT_BYTES + 2);
    }
    // Check size and dimensions before passing untrusted image data to the decoder.
    let png = raw::register_format("PNG")?.get();
    if raw::is_format_avail(png) {
        let mut header = [0_u8; 24];
        if format_size(png)? > MAX_IMAGE_BYTES || raw::get(png, &mut header).ok()? != header.len() {
            return Some(false);
        }
        let width = u32::from_be_bytes(header[16..20].try_into().ok()?);
        let height = u32::from_be_bytes(header[20..24].try_into().ok()?);
        if &header[..8] != b"\x89PNG\r\n\x1a\n" || !valid_size(width, height) {
            return Some(false);
        }
    }
    for format in [formats::CF_DIBV5, formats::CF_DIB] {
        if raw::is_format_avail(format) {
            let mut header = [0_u8; 12];
            if format_size(format)? > MAX_IMAGE_PIXELS * 4 + 1024 * 1024
                || raw::get(format, &mut header).ok()? != header.len()
            {
                return Some(false);
            }
            let header_size = u32::from_le_bytes(header[..4].try_into().ok()?);
            let (width, height) = if header_size == 12 && format == formats::CF_DIB {
                (
                    u16::from_le_bytes(header[4..6].try_into().ok()?) as u32,
                    u16::from_le_bytes(header[6..8].try_into().ok()?) as u32,
                )
            } else {
                if header_size < if format == formats::CF_DIBV5 { 124 } else { 40 } {
                    return Some(false);
                }
                let width = i32::from_le_bytes(header[4..8].try_into().ok()?);
                let height = i32::from_le_bytes(header[8..12].try_into().ok()?);
                (u32::try_from(width).unwrap_or(0), height.unsigned_abs())
            };
            if !valid_size(width, height) {
                return Some(false);
            }
        }
    }
    Some(true)
}

fn format_size(format: u32) -> Option<usize> {
    let handle = raw::get_clipboard_data(format).ok()?;
    Some(unsafe { GlobalSize(HGLOBAL(handle.as_ptr())) })
}

fn valid_size(width: u32, height: u32) -> bool {
    let pixels = u64::from(width) * u64::from(height);
    (1..=MAX_IMAGE_PIXELS as u64).contains(&pixels)
}

fn open_for_write(owner: isize) -> Result<Clipboard, String> {
    (0..6)
        .find_map(|attempt| {
            if attempt > 0 {
                thread::sleep(Duration::from_millis(25));
            }
            Clipboard::new_for(owner as *mut std::ffi::c_void).ok()
        })
        .ok_or_else(|| "Não foi possível abrir o clipboard do Windows.".into())
}

fn write_private(
    owner: isize,
    write_data: impl FnOnce() -> Result<(), String>,
) -> Result<Option<u32>, String> {
    let formats = [EXCLUDE, HISTORY, CLOUD, VIEWER_IGNORE, TRANSFER_ID]
        .map(|name| raw::register_format(name).map(|format| format.get()));
    let [Some(exclude), Some(history), Some(cloud), Some(viewer_ignore), Some(transfer_format)] =
        formats
    else {
        return Err("Não foi possível preparar os marcadores privados do clipboard.".into());
    };
    let mut transfer = [0_u8; 16];
    SystemRandom::new()
        .fill(&mut transfer)
        .map_err(|_| "Não foi possível identificar a cópia privada.")?;
    let clipboard = open_for_write(owner)?;
    raw::empty().map_err(|_| "Não foi possível preparar o clipboard do Windows.")?;
    // Set markers before sensitive content while the same clipboard lock is held.
    for format in [exclude, history, cloud, viewer_ignore] {
        raw::set_without_clear(format, &0_u32.to_le_bytes())
            .map_err(|_| "Não foi possível marcar a cópia como privada.")?;
    }
    raw::set_without_clear(transfer_format, &transfer)
        .map_err(|_| "Não foi possível identificar a cópia privada.")?;
    if let Err(error) = write_data() {
        let _ = raw::empty();
        return Err(error);
    }
    drop(clipboard);
    // Verify ownership of the just-written content after closing the clipboard.
    // Windows may finalize its sequence on close, and another app can write in between.
    let Ok(_readback) = Clipboard::new() else {
        return Ok(None);
    };
    let mut actual = [0_u8; 16];
    if raw::get(transfer_format, &mut actual).ok() == Some(actual.len()) && actual == transfer {
        return Ok(Some(sequence()));
    }
    Ok(None)
}

pub(super) fn write_text(owner: isize, text: &str) -> Result<Option<u32>, String> {
    write_private(owner, || {
        raw::set_string_with(text, clipboard_win::options::NoClear)
            .map_err(|_| "Não foi possível copiar o texto privado.".into())
    })
}

pub(super) fn write_png(owner: isize, bytes: &[u8]) -> Result<Option<u32>, String> {
    let mut reader =
        image::ImageReader::with_format(std::io::Cursor::new(bytes), image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_alloc = Some((MAX_IMAGE_PIXELS * 4) as u64);
    reader.limits(limits);
    let rgba = reader
        .decode()
        .map_err(|_| "Imagem inválida.")?
        .into_rgba8();
    let (width, height) = rgba.dimensions();
    if !valid_size(width, height) {
        return Err("Imagem acima do limite do histórico.".into());
    }

    let dib = encode_dib(rgba);
    let png = png_format()?;
    write_private(owner, || write_image_formats(png, bytes, &dib))
}

pub(crate) fn write_capture_png(owner: isize, bytes: &[u8]) -> Result<(), String> {
    let rgba = image::load_from_memory_with_format(bytes, image::ImageFormat::Png)
        .map_err(|error| format!("Falha ao decodificar PNG para clipboard: {error}"))?
        .into_rgba8();
    let dib = encode_dib(rgba);
    let png = png_format()?;

    let _clipboard = open_for_write(owner)?;
    raw::empty().map_err(|error| format!("Falha ao preparar o clipboard: {error}"))?;
    if let Err(error) = write_image_formats(png, bytes, &dib) {
        let _ = raw::empty();
        return Err(error);
    }
    Ok(())
}

fn png_format() -> Result<u32, String> {
    raw::register_format("PNG")
        .map(|format| format.get())
        .ok_or_else(|| "Formato PNG indisponível.".into())
}

fn write_image_formats(png: u32, bytes: &[u8], dib: &[u8]) -> Result<(), String> {
    raw::set_without_clear(png, bytes)
        .map_err(|error| format!("Falha ao copiar PNG para clipboard: {error}"))?;
    raw::set_without_clear(formats::CF_DIBV5, dib)
        .map_err(|error| format!("Falha ao copiar bitmap para clipboard: {error}"))
}

fn encode_dib(mut rgba: image::RgbaImage) -> Zeroizing<Vec<u8>> {
    let (width, height) = rgba.dimensions();
    let header = BITMAPV5HEADER {
        bV5Size: size_of::<BITMAPV5HEADER>() as u32,
        bV5Width: width as i32,
        bV5Height: height as i32,
        bV5Planes: 1,
        bV5BitCount: 32,
        bV5Compression: BI_BITFIELDS,
        bV5SizeImage: rgba.as_raw().len() as u32,
        bV5RedMask: 0x00ff_0000,
        bV5GreenMask: 0x0000_ff00,
        bV5BlueMask: 0x0000_00ff,
        bV5AlphaMask: 0xff00_0000,
        bV5CSType: 0x7352_4742, // LCS_sRGB
        bV5Intent: 4,           // LCS_GM_IMAGES
        ..Default::default()
    };
    // BITMAPV5HEADER consists of fixed Windows integer fields without padding.
    let header_bytes = unsafe {
        std::slice::from_raw_parts(
            (&header as *const BITMAPV5HEADER).cast::<u8>(),
            size_of::<BITMAPV5HEADER>(),
        )
    };
    let mut dib = Zeroizing::new(Vec::with_capacity(header_bytes.len() + rgba.as_raw().len()));
    dib.extend_from_slice(header_bytes);
    for row in rgba.chunks_exact_mut(width as usize * 4).rev() {
        for pixel in row.chunks_exact_mut(4) {
            pixel.swap(0, 2);
        }
        dib.extend_from_slice(row);
    }
    rgba.as_mut().zeroize();
    dib
}
