use super::{capture_virtual_screen_gdi, dxgi::DesktopDuplication, write_bgra_capture};
use crate::platform::NativeWorkspaceCapture;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, SyncSender},
        OnceLock,
    },
    time::{Duration, Instant},
};
use windows::Win32::{
    Foundation::RECT,
    UI::{
        HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
        WindowsAndMessaging::{
            GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
            SM_YVIRTUALSCREEN,
        },
    },
};

type Reply = SyncSender<Result<NativeWorkspaceCapture, String>>;
static WORKER: OnceLock<Result<SyncSender<Reply>, String>> = OnceLock::new();
static WORKER_READY: AtomicBool = AtomicBool::new(false);
const RETRY_DELAY: Duration = Duration::from_secs(5);
const CAPTURE_WAIT: Duration = Duration::from_millis(750);

fn desktop_bounds() -> RECT {
    unsafe {
        let left = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let top = GetSystemMetrics(SM_YVIRTUALSCREEN);
        RECT {
            left,
            top,
            right: left + GetSystemMetrics(SM_CXVIRTUALSCREEN),
            bottom: top + GetSystemMetrics(SM_CYVIRTUALSCREEN),
        }
    }
}

fn initialize_dxgi(bounds: RECT) -> Option<DesktopDuplication> {
    match DesktopDuplication::new(bounds) {
        Ok(mut duplication) => {
            // Warm up first frame in background so staging textures, D3D pipeline,
            // and initial frame buffer are ready immediately on the first real capture.
            if let Err(error) = duplication.warm_up_first_frame(bounds) {
                eprintln!("[LuminaShot][capture] DXGI warmup non-fatal warning: {error}");
            }
            eprintln!("[LuminaShot][capture] backend=dxgi ready");
            Some(duplication)
        }
        Err(error) => {
            eprintln!("[LuminaShot][capture] backend=gdi reason={error}");
            None
        }
    }
}

fn worker() -> Result<&'static SyncSender<Reply>, String> {
    WORKER.get_or_init(|| {
        let (sender, receiver) = mpsc::sync_channel::<Reply>(1);
        std::thread::Builder::new().name("luminashot-capture".into()).spawn(move || {
            // Physical coordinates must match the per-monitor-aware Tauri UI.
            unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); }
            let mut duplication = initialize_dxgi(desktop_bounds());
            let mut retry_at = Instant::now() + RETRY_DELAY;
            loop {
                WORKER_READY.store(true, Ordering::Release);
                let request = receiver.recv();
                WORKER_READY.store(false, Ordering::Release);
                let reply = match request {
                    Ok(reply) => reply,
                    Err(_) => break,
                };
                let bounds = desktop_bounds();
                let capture = if let Some(dxgi) = duplication.as_mut() {
                    match dxgi.capture(bounds) {
                        Ok(pixels) => write_bgra_capture(bounds.right - bounds.left,
                            bounds.bottom - bounds.top, pixels).map(|image_path| NativeWorkspaceCapture {
                                image: None, image_path: Some(image_path), virtual_x: bounds.left,
                                virtual_y: bounds.top, width: (bounds.right - bounds.left) as u32,
                                height: (bounds.bottom - bounds.top) as u32,
                            }),
                        Err(error) => {
                            eprintln!("[LuminaShot][capture] DXGI indisponivel, usando GDI: {error}");
                            // Includes display changes, lock/unlock, device loss,
                            // RDP and other duplication clients taking all slots.
                            duplication = None;
                            retry_at = Instant::now() + RETRY_DELAY;
                            capture_virtual_screen_gdi()
                        }
                    }
                } else { capture_virtual_screen_gdi() };
                if let Err(mpsc::SendError(Ok(capture))) = reply.send(capture) {
                    // A cancelled requester cannot consume the temporary file.
                    if let Some(path) = capture.image_path { let _ = std::fs::remove_file(path); }
                }
                if duplication.is_none() && Instant::now() >= retry_at {
                    // Retry only after delivering a real capture. Never poll
                    // the GPU while idle or hold a screenshot behind startup.
                    duplication = initialize_dxgi(desktop_bounds());
                    retry_at = Instant::now() + RETRY_DELAY;
                }
            }
        }).map_err(|e| format!("Falha ao iniciar o worker de captura: {e}"))?;
        Ok(sender)
    }).as_ref().map_err(Clone::clone)
}

/// Prepares GPU resources and an initial frame without writing a capture file.
pub fn warm_up() {
    let _ = worker();
}

pub fn capture_virtual_screen() -> Result<NativeWorkspaceCapture, String> {
    // GDI fallback runs on the requesting thread, which may be a Tokio pool
    // thread rather than the dedicated per-monitor-aware capture worker.
    let previous =
        unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let _dpi = scopeguard::guard(previous, |context| {
        if !context.0.is_null() {
            unsafe {
                SetThreadDpiAwarenessContext(context);
            }
        }
    });
    let worker = worker()?;
    try_worker_capture(worker, WORKER_READY.load(Ordering::Acquire), CAPTURE_WAIT)
        .unwrap_or_else(capture_virtual_screen_gdi)
}

fn try_worker_capture(
    worker: &SyncSender<Reply>,
    ready: bool,
    timeout: Duration,
) -> Option<Result<NativeWorkspaceCapture, String>> {
    if !ready {
        // At login, D3D initialization can take seconds. Do not queue the first
        // screenshot behind it (or behind a slow previous GPU readback).
        return None;
    }
    let (sender, receiver) = mpsc::sync_channel(1);
    if worker.try_send(sender).is_err() {
        return None;
    }
    let result = receiver.recv_timeout(timeout);
    // Drop before falling back so a late reply deletes its unused BMP.
    drop(receiver);
    result.ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_capture_does_not_queue_behind_driver_initialization() {
        let (worker, requests) = mpsc::sync_channel(1);
        assert!(try_worker_capture(&worker, false, CAPTURE_WAIT).is_none());
        assert!(matches!(
            requests.try_recv(),
            Err(mpsc::TryRecvError::Empty)
        ));
    }

    #[test]
    fn stalled_gpu_times_out_and_discards_late_replies() {
        let (worker, requests) = mpsc::sync_channel(1);
        assert!(try_worker_capture(&worker, true, Duration::from_millis(5)).is_none());
        let reply = requests.try_recv().unwrap();
        assert!(reply.send(Err("late reply".into())).is_err());
    }

    #[test]
    fn full_capture_queue_uses_fallback_without_blocking() {
        let (worker, _requests) = mpsc::sync_channel(1);
        let (reply, _receiver) = mpsc::sync_channel(1);
        worker.send(reply).unwrap();
        assert!(try_worker_capture(&worker, true, CAPTURE_WAIT).is_none());
    }
}
