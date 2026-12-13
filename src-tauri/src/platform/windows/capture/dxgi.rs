//! On-demand Desktop Duplication. Devices and staging textures stay on the
//! capture worker; no frames are polled or copied while the app is idle.
use windows::{
    core::Interface,
    Win32::{
        Foundation::{HMODULE, RECT},
        Graphics::{
            Direct3D::D3D_DRIVER_TYPE_UNKNOWN,
            Direct3D11::{
                D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
                D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT,
                D3D11_CREATE_DEVICE_SINGLETHREADED, D3D11_MAPPED_SUBRESOURCE, D3D11_MAP_READ,
                D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
            },
            Dxgi::{
                Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_MODE_ROTATION_IDENTITY},
                CreateDXGIFactory1, IDXGIFactory1, IDXGIOutput, IDXGIOutput1,
                IDXGIOutputDuplication, DXGI_ERROR_NOT_FOUND, DXGI_ERROR_WAIT_TIMEOUT,
                DXGI_OUTDUPL_FRAME_INFO,
            },
        },
    },
};

struct Output {
    output: IDXGIOutput,
    rect: RECT,
    context: ID3D11DeviceContext,
    duplication: IDXGIOutputDuplication,
    staging: ID3D11Texture2D,
    frame_owned: bool,
    has_pixels: bool,
}

impl Output {
    fn copy_into(&mut self, pixels: &mut [u8], bounds: RECT) -> Result<(), String> {
        unsafe {
            let desc = self.output.GetDesc().map_err(|e| e.to_string())?;
            if !desc.AttachedToDesktop.as_bool()
                || desc.DesktopCoordinates != self.rect
                || desc.Rotation != DXGI_MODE_ROTATION_IDENTITY
            {
                return Err("A configuracao dos monitores mudou.".into());
            }
            // Holding ownership between requests avoids needless desktop
            // copies by the OS. Release immediately before the next acquire.
            if self.frame_owned {
                self.frame_owned = false;
                self.duplication.ReleaseFrame().map_err(|e| e.to_string())?;
            }
            let mut info = DXGI_OUTDUPL_FRAME_INFO::default();
            let mut resource = None;
            let acquire_res = self
                .duplication
                .AcquireNextFrame(16, &mut info, &mut resource);

            // An idle desktop may not provide its first frame yet. Fall back
            // to GDI instead of synchronously redrawing every desktop window:
            // RDW_UPDATENOW can wait on other applications during login.
            match acquire_res {
                Ok(()) => self.frame_owned = true,
                Err(e) if e.code() == DXGI_ERROR_WAIT_TIMEOUT && self.has_pixels => {
                    // A timeout means no desktop/pointer changes since the
                    // last acquired frame. Our pixels still represent it.
                    return Ok(());
                }
                Err(e) => return Err(e.to_string()),
            }
            let source: ID3D11Texture2D = resource
                .ok_or("DXGI nao retornou a textura do desktop.")?
                .cast()
                .map_err(|e| e.to_string())?;
            let mut source_desc = D3D11_TEXTURE2D_DESC::default();
            source.GetDesc(&mut source_desc);
            let width = (self.rect.right - self.rect.left) as usize;
            let height = (self.rect.bottom - self.rect.top) as usize;
            if source_desc.Width as usize != width
                || source_desc.Height as usize != height
                || source_desc.Format != DXGI_FORMAT_B8G8R8A8_UNORM
            {
                return Err("O formato da textura DXGI mudou.".into());
            }
            self.context.CopyResource(&self.staging, &source);
            let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
            self.context
                .Map(&self.staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
                .map_err(|e| e.to_string())?;
            let _unmap = scopeguard::guard((), |_| self.context.Unmap(&self.staging, 0));
            let pitch = mapped.RowPitch as usize;
            if mapped.pData.is_null() || pitch < width * 4 {
                return Err("DXGI retornou um buffer invalido.".into());
            }
            let source = std::slice::from_raw_parts(mapped.pData.cast::<u8>(), pitch * height);
            copy_rows(source, pitch, width, height, pixels, bounds, self.rect)?;
            self.has_pixels = true;
            Ok(())
        }
    }
}

impl Drop for Output {
    fn drop(&mut self) {
        if self.frame_owned {
            unsafe {
                let _ = self.duplication.ReleaseFrame();
            }
        }
    }
}

fn copy_rows(
    source: &[u8],
    pitch: usize,
    width: usize,
    height: usize,
    pixels: &mut [u8],
    bounds: RECT,
    rect: RECT,
) -> Result<(), String> {
    if bounds.right <= bounds.left
        || bounds.bottom <= bounds.top
        || rect.left < bounds.left
        || rect.top < bounds.top
        || rect.right > bounds.right
        || rect.bottom > bounds.bottom
        || rect.right <= rect.left
        || rect.bottom <= rect.top
        || width != (i64::from(rect.right) - i64::from(rect.left)) as usize
        || height != (i64::from(rect.bottom) - i64::from(rect.top)) as usize
    {
        return Err("Dimensoes inconsistentes na captura DXGI.".into());
    }
    let stride = (i64::from(bounds.right) - i64::from(bounds.left)) as usize * 4;
    let x = (i64::from(rect.left) - i64::from(bounds.left)) as usize * 4;
    let y = (i64::from(rect.top) - i64::from(bounds.top)) as usize;
    let rows = (i64::from(bounds.bottom) - i64::from(bounds.top)) as usize;
    if width * 4 > pitch
        || pitch.checked_mul(height).is_none_or(|n| n > source.len())
        || stride.checked_mul(rows).is_none_or(|n| n > pixels.len())
    {
        return Err("Buffer incompleto na captura DXGI.".into());
    }
    for row in 0..height {
        let offset = (y + row) * stride + x;
        pixels[offset..offset + width * 4]
            .copy_from_slice(&source[row * pitch..row * pitch + width * 4]);
    }
    Ok(())
}

pub(super) struct DesktopDuplication {
    factory: IDXGIFactory1,
    outputs: Vec<Output>,
    bounds: RECT,
    pixels: Vec<u8>,
}

impl DesktopDuplication {
    pub fn new(bounds: RECT) -> Result<Self, String> {
        unsafe {
            let factory: IDXGIFactory1 = CreateDXGIFactory1().map_err(|e| e.to_string())?;
            let mut outputs = Vec::new();
            let mut adapter_index = 0;
            loop {
                let adapter = match factory.EnumAdapters1(adapter_index) {
                    Ok(adapter) => adapter,
                    Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                    Err(e) => return Err(e.to_string()),
                };
                adapter_index += 1;
                let mut device: Option<ID3D11Device> = None;
                let mut context: Option<ID3D11DeviceContext> = None;
                let mut output_index = 0;
                loop {
                    let output = match adapter.EnumOutputs(output_index) {
                        Ok(output) => output,
                        Err(e) if e.code() == DXGI_ERROR_NOT_FOUND => break,
                        Err(e) => return Err(e.to_string()),
                    };
                    output_index += 1;
                    let desc = output.GetDesc().map_err(|e| e.to_string())?;
                    if !desc.AttachedToDesktop.as_bool() {
                        continue;
                    }
                    // Rotated displays use the existing GDI backend, which
                    // already provides correctly oriented physical pixels.
                    if desc.Rotation != DXGI_MODE_ROTATION_IDENTITY {
                        return Err("Monitor rotacionado: usando captura GDI.".into());
                    }
                    if device.is_none() {
                        D3D11CreateDevice(
                            &adapter,
                            D3D_DRIVER_TYPE_UNKNOWN,
                            HMODULE::default(),
                            D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_SINGLETHREADED,
                            None,
                            D3D11_SDK_VERSION,
                            Some(&mut device),
                            None,
                            Some(&mut context),
                        )
                        .map_err(|e| e.to_string())?;
                    }
                    let device = device.as_ref().ok_or("D3D11 nao retornou o dispositivo.")?;
                    let context = context.as_ref().ok_or("D3D11 nao retornou o contexto.")?;
                    let duplication = output
                        .cast::<IDXGIOutput1>()
                        .map_err(|e| e.to_string())?
                        .DuplicateOutput(device)
                        .map_err(|e| e.to_string())?;
                    let duplicate_desc = duplication.GetDesc();
                    let rect = desc.DesktopCoordinates;
                    if rect.left < bounds.left
                        || rect.top < bounds.top
                        || rect.right > bounds.right
                        || rect.bottom > bounds.bottom
                        || rect.right <= rect.left
                        || rect.bottom <= rect.top
                        || duplicate_desc.ModeDesc.Width != (rect.right - rect.left) as u32
                        || duplicate_desc.ModeDesc.Height != (rect.bottom - rect.top) as u32
                        || duplicate_desc.ModeDesc.Format != DXGI_FORMAT_B8G8R8A8_UNORM
                    {
                        return Err("Dimensoes do desktop DXGI inconsistentes.".into());
                    }
                    let texture_desc = D3D11_TEXTURE2D_DESC {
                        Width: duplicate_desc.ModeDesc.Width,
                        Height: duplicate_desc.ModeDesc.Height,
                        MipLevels: 1,
                        ArraySize: 1,
                        Format: duplicate_desc.ModeDesc.Format,
                        SampleDesc: windows::Win32::Graphics::Dxgi::Common::DXGI_SAMPLE_DESC {
                            Count: 1,
                            Quality: 0,
                        },
                        Usage: D3D11_USAGE_STAGING,
                        CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
                        ..Default::default()
                    };
                    let mut staging = None;
                    device
                        .CreateTexture2D(&texture_desc, None, Some(&mut staging))
                        .map_err(|e| e.to_string())?;
                    outputs.push(Output {
                        output,
                        rect,
                        context: context.clone(),
                        duplication,
                        staging: staging.ok_or("D3D11 nao retornou a textura.")?,
                        frame_owned: false,
                        has_pixels: false,
                    });
                }
            }
            if outputs.is_empty() {
                return Err("Nenhum monitor DXGI disponivel.".into());
            }
            let covered = RECT {
                left: outputs.iter().map(|o| o.rect.left).min().unwrap(),
                top: outputs.iter().map(|o| o.rect.top).min().unwrap(),
                right: outputs.iter().map(|o| o.rect.right).max().unwrap(),
                bottom: outputs.iter().map(|o| o.rect.bottom).max().unwrap(),
            };
            if covered != bounds {
                return Err("DXGI nao cobre todo o desktop virtual.".into());
            }
            let width = i64::from(bounds.right) - i64::from(bounds.left);
            let height = i64::from(bounds.bottom) - i64::from(bounds.top);
            let byte_len = width
                .checked_mul(height)
                .and_then(|n| n.checked_mul(4))
                .filter(|n| width > 0 && height > 0 && *n <= (u32::MAX - 54) as i64)
                .ok_or("Desktop DXGI excede o tamanho suportado.")?
                as usize;
            Ok(Self {
                factory,
                outputs,
                bounds,
                pixels: vec![0; byte_len],
            })
        }
    }

    pub fn capture(&mut self, bounds: RECT) -> Result<&[u8], String> {
        if bounds != self.bounds || !unsafe { self.factory.IsCurrent() }.as_bool() {
            return Err("A configuracao do desktop mudou.".into());
        }
        for output in &mut self.outputs {
            output.copy_into(&mut self.pixels, bounds)?;
        }
        Ok(&self.pixels)
    }

    pub fn warm_up_first_frame(&mut self, bounds: RECT) -> Result<(), String> {
        self.capture(bounds).map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_padded_rows_at_negative_monitor_origin_without_touching_gaps() {
        let bounds = RECT {
            left: -2,
            top: -1,
            right: 2,
            bottom: 2,
        };
        let mut pixels = vec![0; 4 * 3 * 4];
        let source = [
            1, 2, 3, 4, 5, 6, 7, 8, 99, 99, 99, 99, 9, 10, 11, 12, 13, 14, 15, 16, 99, 99, 99, 99,
        ];
        let rect = RECT {
            left: -1,
            top: 0,
            right: 1,
            bottom: 2,
        };
        copy_rows(&source, 12, 2, 2, &mut pixels, bounds, rect).unwrap();
        assert_eq!(&pixels[20..28], &source[..8]);
        assert_eq!(&pixels[36..44], &source[12..20]);
        assert!(pixels[..20]
            .iter()
            .chain(&pixels[28..36])
            .chain(&pixels[44..])
            .all(|n| *n == 0));
    }

    #[test]
    fn rejects_short_buffers_and_out_of_bounds_monitor_before_copying() {
        let bounds = RECT {
            left: 0,
            top: 0,
            right: 2,
            bottom: 2,
        };
        let mut target = [0; 16];
        assert!(copy_rows(&[0; 15], 8, 2, 2, &mut target, bounds, bounds).is_err());
        assert!(copy_rows(&[0; 16], 7, 2, 2, &mut target, bounds, bounds).is_err());
        let outside = RECT {
            left: -1,
            top: 0,
            right: 1,
            bottom: 2,
        };
        assert!(copy_rows(&[0; 16], 8, 2, 2, &mut target, bounds, outside).is_err());
        assert!(copy_rows(&[0; 16], 8, 2, 2, &mut target[..15], bounds, bounds).is_err());
        assert_eq!(target, [0; 16]);
    }
}
