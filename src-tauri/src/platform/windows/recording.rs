mod audio;
mod encoder;
mod visuals;

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{
    Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use windows::{
    core::w,
    Win32::{
        Foundation::{FreeLibrary, RECT},
        Graphics::Gdi::{GetDC, ReleaseDC},
        Media::MediaFoundation::{MFShutdown, MFStartup, MFSTARTUP_FULL, MF_VERSION},
        System::{
            Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED},
            LibraryLoader::{LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32},
        },
        UI::{
            HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
            WindowsAndMessaging::{
                GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
                SM_YVIRTUALSCREEN,
            },
        },
    },
};

use super::{capture::dib::DesktopBitmap, overlay::capture_bounds};
use crate::commands::overlay::{is_capture_overlay_window, wait_for_capture_compositor};
use crate::platform::{default_recording_countdown_seconds, MAX_RECORDING_COUNTDOWN_SECONDS};
use audio::{AudioSettings, AudioSource, AudioTimeline};
use encoder::{Encoder, VideoQuality, TICKS_PER_SECOND};

const WINDOW_LABEL: &str = "screen-recording";
const PANEL_WIDTH: f64 = 224.0;
const PANEL_HEIGHT: f64 = 36.0;
const MESSAGE_POLL: Duration = Duration::from_millis(25);
const DEFAULT_FPS: u32 = 30;
const AUDIO_DELAY_TICKS: i64 = 800_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RecordingRequest {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    #[serde(default)]
    quality: VideoQuality,
    #[serde(default = "default_fps")]
    fps: u32,
    #[serde(default = "default_recording_countdown_seconds")]
    countdown_seconds: u8,
    #[serde(flatten)]
    audio: AudioSettings,
}

fn default_fps() -> u32 {
    DEFAULT_FPS
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Phase {
    Starting,
    Countdown,
    Recording,
    Paused,
    Saving,
    Saved,
    Cancelled,
    Failed,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RecordingStatus {
    phase: Phase,
    countdown: Option<u8>,
    #[serde(flatten)]
    audio: AudioSettings,
    audio_pending: AudioSettings,
    audio_warning: Option<&'static str>,
    elapsed_ms: i64,
    message: Option<String>,
    path: Option<String>,
    size_bytes: Option<u64>,
}

impl RecordingStatus {
    fn starting(audio: AudioSettings) -> Self {
        Self {
            phase: Phase::Starting,
            countdown: None,
            audio,
            audio_pending: AudioSettings::default(),
            audio_warning: None,
            elapsed_ms: 0,
            message: None,
            path: None,
            size_bytes: None,
        }
    }

    fn done(&self) -> bool {
        matches!(self.phase, Phase::Saved | Phase::Cancelled | Phase::Failed)
    }

    fn update_audio(&mut self, audio: &AudioTimeline) {
        self.audio = audio.settings();
        self.audio_pending = audio.starting();
        self.audio_warning = audio.warning();
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum RecordingAction {
    Pause,
    Resume,
    ToggleMicrophone,
    ToggleSystemAudio,
    Finish,
}

impl RecordingAction {
    fn audio_source(&self) -> Option<AudioSource> {
        match self {
            Self::ToggleMicrophone => Some(AudioSource::Microphone),
            Self::ToggleSystemAudio => Some(AudioSource::System),
            _ => None,
        }
    }
}

struct Session {
    commands: mpsc::Sender<RecordingAction>,
    status: Arc<Mutex<RecordingStatus>>,
    worker: JoinHandle<()>,
}

#[derive(Default)]
pub(crate) struct Recorder {
    starting: AtomicBool,
    session: Mutex<Option<Session>>,
}

impl Recorder {
    pub(crate) fn finish_on_exit(&self) {
        if let Some(session) = self.session.lock().unwrap().take() {
            let _ = session.commands.send(RecordingAction::Finish);
            let _ = session.worker.join();
        }
    }
}

#[tauri::command]
pub(crate) async fn start_screen_recording(
    window: WebviewWindow,
    request: RecordingRequest,
) -> Result<(), String> {
    if !is_capture_overlay_window(window.label()) {
        return Err("Abra a seleção de área para começar a gravação.".into());
    }
    let rect = capture_bounds(request.x, request.y, request.width, request.height)?;
    if request.width < 64 || request.height < 64 {
        return Err("Selecione uma área de pelo menos 64 × 64 pixels.".into());
    }

    let app = window.app_handle();
    let directory = app
        .path()
        .video_dir()
        .map_err(|error| format!("Pasta de vídeos indisponível: {error}"))?
        .join("LuminaShot");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Falha ao preparar a pasta de vídeos: {error}"))?;
    let pending = tempfile::Builder::new()
        .prefix(".luminashot-gravando-")
        .suffix(".mp4")
        .tempfile_in(&directory)
        .map_err(|error| format!("Falha ao criar o arquivo de gravação: {error}"))?
        .into_temp_path();

    let recorder = app.state::<Recorder>();
    if recorder.starting.swap(true, Ordering::AcqRel) {
        return Err("Uma gravação já está sendo iniciada.".into());
    }
    let _starting = scopeguard::guard((), |()| recorder.starting.store(false, Ordering::Release));
    if recorder.session.lock().unwrap().is_some() {
        return Err("Finalize ou feche o painel da gravação anterior para começar outra.".into());
    }

    let panel = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL,
        WebviewUrl::App("index.html?recording=1".into()),
    )
    .title(crate::service_mode::localize("Gravação · LuminaShot", "Recording · LuminaShot"))
    .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
    .resizable(false)
    .decorations(false)
    .shadow(false)
    .always_on_top(true)
    .focused(false)
    .visible(false)
    .transparent(true)
    .content_protected(true)
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
    .build()
    .map_err(|error| format!("Falha ao abrir o painel de gravação: {error}"))?;

    let monitor = window
        .monitor_from_point(
            f64::from(rect.left + rect.right) / 2.0,
            f64::from(rect.top + rect.bottom) / 2.0,
        )
        .ok()
        .flatten()
        .or_else(|| window.current_monitor().ok().flatten());
    if let Some(monitor) = monitor {
        let area = monitor.work_area();
        let scale = monitor.scale_factor();
        let width = (PANEL_WIDTH * scale).round() as i32;
        let height = (PANEL_HEIGHT * scale).round() as i32;
        let margin = (10.0 * scale).round() as i32;
        let left = area.position.x + margin;
        let right = (area.position.x + area.size.width as i32 - width - margin).max(left);
        let top = area.position.y + margin;
        let bottom = (area.position.y + area.size.height as i32 - height - margin).max(top);
        let above = rect.top - height - margin;
        let below = rect.bottom + margin;
        let y = if above >= top {
            above
        } else if below <= bottom {
            below
        } else {
            rect.top + margin
        };
        let x = (rect.left + (rect.right - rect.left - width) / 2).clamp(left, right);
        let _ = panel.set_position(PhysicalPosition::new(x, y.clamp(top, bottom)));
    }

    let status = Arc::new(Mutex::new(RecordingStatus::starting(request.audio)));
    let worker_status = status.clone();
    let close_status = status.clone();
    let (commands, input) = mpsc::channel();
    let close_commands = commands.clone();
    let panel_app = app.clone();
    panel.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } if !close_status.lock().unwrap().done() => {
            api.prevent_close();
            let _ = close_commands.send(RecordingAction::Finish);
        }
        WindowEvent::Destroyed => {
            let _ = close_commands.send(RecordingAction::Finish);
            let recorder = panel_app.state::<Recorder>();
            let mut session = recorder.session.lock().unwrap();
            if session
                .as_ref()
                .is_some_and(|session| Arc::ptr_eq(&session.status, &close_status))
            {
                session.take();
            }
        }
        _ => {}
    });

    let start = async {
        let (ready, mut hidden) = tauri::async_runtime::channel(1);
        let overlays = app
            .webview_windows()
            .into_values()
            .filter(|overlay| is_capture_overlay_window(overlay.label()))
            .collect::<Vec<_>>();
        let controls = panel.clone();
        window
            .run_on_main_thread(move || {
                let mut hidden_overlays = Vec::new();
                let result = (|| {
                    for overlay in overlays {
                        if overlay.is_visible()? {
                            overlay.hide()?;
                            hidden_overlays.push(overlay);
                        }
                    }
                    controls.show()
                })();
                if result.is_err() {
                    for overlay in &hidden_overlays {
                        let _ = overlay.show();
                    }
                }
                let _ = ready.try_send(result.map(|()| hidden_overlays));
            })
            .map_err(|error| error.to_string())?;
        let hidden_overlays = hidden
            .recv()
            .await
            .ok_or("A seleção de área foi encerrada.")?
            .map_err(|error| error.to_string())?;

        let worker = thread::Builder::new()
            .name("luminashot-recording".into())
            .spawn(move || {
                let _ = wait_for_capture_compositor();
                let result =
                    record(rect, &request, &worker_status, input, &pending).and_then(|outcome| {
                        match outcome {
                            RecordingOutcome::Finished => {
                                save_recording(pending, &directory).map(Some)
                            }
                            RecordingOutcome::Cancelled => Ok(None),
                        }
                    });
                let mut status = worker_status.lock().unwrap();
                match result {
                    Ok(Some((path, size))) => {
                        status.phase = Phase::Saved;
                        status.path = Some(path.to_string_lossy().into_owned());
                        status.size_bytes = Some(size);
                    }
                    Ok(None) => status.phase = Phase::Cancelled,
                    Err(error) => {
                        status.phase = Phase::Failed;
                        status.message = Some(error);
                    }
                }
                status.countdown = None;
                status.audio = AudioSettings::default();
                status.audio_pending = AudioSettings::default();
            })
            .map_err(|error| error.to_string());
        if worker.is_err() {
            for overlay in hidden_overlays {
                let _ = overlay.show();
            }
        }
        worker
    }
    .await;
    match start {
        Ok(worker) => {
            *recorder.session.lock().unwrap() = Some(Session {
                commands,
                status,
                worker,
            });
            Ok(())
        }
        Err(error) => {
            let _ = panel.destroy();
            let _ = window.show();
            let _ = window.set_focus();
            Err(format!("Falha ao iniciar a gravação: {error}"))
        }
    }
}

#[tauri::command]
pub(crate) fn screen_recording_status(
    window: WebviewWindow,
) -> Result<Option<RecordingStatus>, String> {
    let recorder = recording_panel(&window)?;
    let session = recorder.session.lock().unwrap();
    Ok(session
        .as_ref()
        .map(|session| session.status.lock().unwrap().clone()))
}

#[tauri::command]
pub(crate) fn control_screen_recording(
    window: WebviewWindow,
    action: RecordingAction,
) -> Result<(), String> {
    let recorder = recording_panel(&window)?;
    let session = recorder.session.lock().unwrap();
    let session = session.as_ref().ok_or("Sessão de gravação indisponível.")?;
    if session.status.lock().unwrap().done() {
        return Ok(());
    }
    session
        .commands
        .send(action)
        .map_err(|_| "A gravação já foi encerrada.".into())
}

fn recording_panel(window: &WebviewWindow) -> Result<tauri::State<'_, Recorder>, String> {
    if window.label() != WINDOW_LABEL {
        return Err("Controle disponível no painel de gravação.".into());
    }
    Ok(window.state::<Recorder>())
}

fn recording_dimensions(rect: RECT, quality: VideoQuality) -> (u32, u32) {
    let width = f64::from(rect.right - rect.left);
    let height = f64::from(rect.bottom - rect.top);
    let (long, short) = quality.resolution_limit();
    let scale = (long / width.max(height))
        .min(short / width.min(height))
        .min(1.0);
    (
        ((width * scale).round() as u32 & !1).max(64),
        ((height * scale).round() as u32 & !1).max(64),
    )
}

fn validate_desktop_bounds(region: RECT) -> Result<(), String> {
    let desktop = unsafe {
        capture_bounds(
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN) as u32,
            GetSystemMetrics(SM_CYVIRTUALSCREEN) as u32,
        )?
    };
    if region.left < desktop.left
        || region.top < desktop.top
        || region.right > desktop.right
        || region.bottom > desktop.bottom
    {
        return Err(
            "A configuração dos monitores mudou. Faça uma nova seleção para gravar.".into(),
        );
    }
    Ok(())
}

enum RecordingOutcome {
    Finished,
    Cancelled,
}

fn run_countdown(
    status: &Mutex<RecordingStatus>,
    input: &mpsc::Receiver<RecordingAction>,
    duration_seconds: u8,
    mut audio: AudioSettings,
    mut show_seconds: impl FnMut(u8),
) -> Option<AudioSettings> {
    let deadline = Instant::now() + Duration::from_secs(u64::from(duration_seconds));
    let mut seconds_shown = 0;
    loop {
        visuals::dispatch_messages();
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Some(audio);
        }
        let seconds = (remaining.as_secs() + u64::from(remaining.subsec_nanos() != 0)) as u8;
        if seconds != seconds_shown {
            show_seconds(seconds);
            let mut state = status.lock().unwrap();
            state.phase = Phase::Countdown;
            state.countdown = Some(seconds);
            state.audio_pending = AudioSettings::default();
            seconds_shown = seconds;
        }
        match input.recv_timeout(remaining.min(MESSAGE_POLL)) {
            Ok(RecordingAction::Finish) | Err(mpsc::RecvTimeoutError::Disconnected) => return None,
            Ok(action) => {
                if let Some(source) = action.audio_source() {
                    audio.toggle(source);
                    status.lock().unwrap().audio = audio;
                }
            }
            _ => {}
        }
    }
}

fn record(
    region: RECT,
    request: &RecordingRequest,
    status: &Mutex<RecordingStatus>,
    input: mpsc::Receiver<RecordingAction>,
    pending: &Path,
) -> Result<RecordingOutcome, String> {
    let load_media_library = |name| {
        unsafe { LoadLibraryExW(name, None, LOAD_LIBRARY_SEARCH_SYSTEM32) }
            .map(|library| {
                scopeguard::guard(library, |library| unsafe {
                    let _ = FreeLibrary(library);
                })
            })
            .map_err(|_| {
                "Media Foundation indisponível. No Windows N, instale o Media Feature Pack."
            })
    };
    let _mfplat = load_media_library(w!("mfplat.dll"))?;
    let _mfreadwrite = load_media_library(w!("mfreadwrite.dll"))?;
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|error| format!("Falha ao inicializar o gravador: {error}"))?;
    }
    let _com = scopeguard::guard((), |()| unsafe { CoUninitialize() });
    unsafe { MFStartup(MF_VERSION, MFSTARTUP_FULL) }
        .map_err(|error| format!("Media Foundation indisponível: {error}"))?;
    let _media_foundation = scopeguard::guard((), |()| unsafe {
        let _ = MFShutdown();
    });
    validate_desktop_bounds(region)?;
    let (width, height) = recording_dimensions(region, request.quality);
    let screen = unsafe { GetDC(None) };
    if screen.is_invalid() {
        return Err("Não foi possível acessar a tela para gravar.".into());
    }
    let screen = scopeguard::guard(screen, |screen| unsafe {
        ReleaseDC(None, screen);
    });
    let mut bitmap = DesktopBitmap::new(Some(*screen), width as i32, height as i32)?;
    let audio_error = |error| format!("Falha ao processar o áudio: {error}");
    let mut audio = AudioTimeline::new(request.audio).map_err(audio_error)?;
    audio.prepare();
    let fps = request.fps.clamp(24, 60);
    let frame_ticks = TICKS_PER_SECOND / i64::from(fps);
    let encoder = Encoder::new(pending, width, height, request.quality, fps)
        .map_err(|error| format!("Falha ao iniciar o encoder MP4: {error}"))?;
    let outline = visuals::Outline::show(region)?;
    while audio.preparing() {
        visuals::dispatch_messages();
        audio.poll();
        status.lock().unwrap().update_audio(&audio);
        if !audio.preparing() {
            break;
        }
        match input.recv_timeout(MESSAGE_POLL) {
            Ok(RecordingAction::Finish) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Ok(RecordingOutcome::Cancelled)
            }
            Ok(action) => {
                if let Some(source) = action.audio_source() {
                    audio.toggle(source, true);
                    audio.prepare();
                    status.lock().unwrap().update_audio(&audio);
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
    let countdown_seconds = request
        .countdown_seconds
        .min(MAX_RECORDING_COUNTDOWN_SECONDS);
    let audio_preferences = if countdown_seconds > 0 {
        let badge = visuals::CountdownBadge::show(region)?;
        let _ = wait_for_capture_compositor();
        let Some(audio_preferences) = run_countdown(
            status,
            &input,
            countdown_seconds,
            audio.settings(),
            |seconds| badge.set_seconds(seconds),
        ) else {
            return Ok(RecordingOutcome::Cancelled);
        };
        audio_preferences
    } else {
        audio.settings()
    };
    let _ = wait_for_capture_compositor();
    audio.apply_preferences(audio_preferences);
    audio.resume(0).map_err(audio_error)?;

    let frame_interval = Duration::from_nanos(1_000_000_000 / u64::from(fps));
    let mut next_frame = Instant::now();
    let mut segment_start = next_frame;
    let mut segment_ticks = 0;
    let mut video_end = 0;
    let mut paused = false;
    {
        let mut state = status.lock().unwrap();
        state.countdown = None;
        state.phase = Phase::Recording;
        state.update_audio(&audio);
    }

    loop {
        visuals::dispatch_messages();
        if !paused && Instant::now() >= next_frame {
            let now = Instant::now();
            let segment_elapsed = (now - segment_start).as_nanos() as i64 / 100;
            let time = (segment_ticks + segment_elapsed).max(video_end);
            next_frame += frame_interval;
            if next_frame <= now {
                next_frame = now + frame_interval;
            }
            let frame = match bitmap.record_region(*screen, region) {
                Ok(frame) => frame,
                Err(error) if video_end > 0 => {
                    status.lock().unwrap().message = Some(format!("Gravação encerrada. {error}"));
                    break;
                }
                Err(error) => return Err(error),
            };
            encoder
                .video(frame, time, frame_ticks)
                .map_err(|error| format!("Falha ao codificar o vídeo: {error}"))?;
            video_end = time + frame_ticks;
            audio.poll();
            audio
                .write_until(&encoder, video_end - AUDIO_DELAY_TICKS)
                .map_err(audio_error)?;
            let mut state = status.lock().unwrap();
            state.elapsed_ms = video_end / 10_000;
            state.update_audio(&audio);
        }

        let wait = if paused {
            MESSAGE_POLL
        } else {
            next_frame.saturating_duration_since(Instant::now())
        };
        let action = match input.recv_timeout(wait) {
            Ok(action) => Some(action),
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => None,
        };
        match action {
            Some(RecordingAction::Pause) if !paused => {
                audio.poll();
                audio
                    .write_until(&encoder, video_end)
                    .map_err(audio_error)?;
                audio.suspend();
                paused = true;
                outline.set_paused(true);
                let mut state = status.lock().unwrap();
                state.phase = Phase::Paused;
                state.update_audio(&audio);
            }
            Some(RecordingAction::Resume) if paused => {
                segment_ticks = video_end;
                audio.resume(segment_ticks).map_err(audio_error)?;
                segment_start = Instant::now();
                next_frame = segment_start;
                paused = false;
                outline.set_paused(false);
                let mut state = status.lock().unwrap();
                state.phase = Phase::Recording;
                state.update_audio(&audio);
            }
            Some(RecordingAction::Finish) | None => break,
            Some(action) => {
                if let Some(source) = action.audio_source() {
                    audio.poll();
                    audio.toggle(source, paused);
                    status.lock().unwrap().update_audio(&audio);
                }
            }
        }
    }
    drop(outline);
    status.lock().unwrap().phase = Phase::Saving;
    audio.poll();
    audio
        .write_until(&encoder, video_end)
        .map_err(audio_error)?;
    status.lock().unwrap().update_audio(&audio);
    drop(audio);
    encoder
        .finish()
        .map_err(|error| format!("Falha ao finalizar o arquivo MP4: {error}"))?;
    Ok(RecordingOutcome::Finished)
}

fn save_recording(pending: tempfile::TempPath, directory: &Path) -> Result<(PathBuf, u64), String> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let size = fs::metadata(&pending)
        .map_err(|error| format!("Falha ao ler o vídeo gravado: {error}"))?
        .len();
    let path = directory.join(format!("luminashot-gravacao-{timestamp}.mp4"));
    pending
        .persist_noclobber(&path)
        .map_err(|error| format!("Falha ao publicar o vídeo: {error}"))?;
    Ok((path, size))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn countdown_uses_the_requested_duration_and_toggles_each_audio_source_independently() {
        let settings = AudioSettings {
            microphone: false,
            system_audio: true,
        };
        let status = Mutex::new(RecordingStatus::starting(settings));
        let (commands, input) = mpsc::channel();
        commands.send(RecordingAction::ToggleMicrophone).unwrap();
        commands.send(RecordingAction::ToggleSystemAudio).unwrap();
        let expected = AudioSettings {
            microphone: true,
            system_audio: false,
        };
        let mut displayed = Vec::new();
        let started = Instant::now();
        assert_eq!(
            run_countdown(&status, &input, 2, settings, |seconds| displayed
                .push(seconds)),
            Some(expected)
        );
        assert_eq!(displayed, [2, 1]);
        assert!(started.elapsed() >= Duration::from_secs(2));
        let state = status.lock().unwrap();
        assert_eq!(state.elapsed_ms, 0);
        assert_eq!(state.audio, expected);
    }

    #[test]
    fn finishing_during_countdown_cancels_before_a_frame() {
        let settings = AudioSettings::default();
        let status = Mutex::new(RecordingStatus::starting(settings));
        let (commands, input) = mpsc::channel();
        let mut displayed = Vec::new();
        let result = run_countdown(&status, &input, 5, settings, |seconds| {
            displayed.push(seconds);
            commands.send(RecordingAction::Finish).unwrap();
        });
        assert_eq!(result, None);
        assert_eq!(displayed, [5]);
        assert_eq!(status.lock().unwrap().elapsed_ms, 0);
    }

    #[test]
    fn balanced_video_profile_preserves_smaller_selections_and_caps_large_ones() {
        assert_eq!(
            recording_dimensions(
                capture_bounds(0, 0, 792, 422).unwrap(),
                VideoQuality::Balanced
            ),
            (792, 422)
        );
        assert_eq!(
            recording_dimensions(
                capture_bounds(0, 0, 3840, 2160).unwrap(),
                VideoQuality::Balanced
            ),
            (2560, 1440)
        );
        assert_eq!(
            recording_dimensions(
                capture_bounds(0, 0, 2160, 3840).unwrap(),
                VideoQuality::Balanced
            ),
            (1440, 2560)
        );
    }

    #[test]
    fn recording_ipc_keeps_both_audio_switches_independent() {
        let request: RecordingRequest = serde_json::from_value(serde_json::json!({
            "x": 0, "y": 0, "width": 792, "height": 422,
            "microphone": false, "systemAudio": true,
        }))
        .unwrap();
        assert!(!request.audio.microphone);
        assert!(request.audio.system_audio);
        assert_eq!(request.countdown_seconds, 3);
        let status = serde_json::to_value(RecordingStatus::starting(request.audio)).unwrap();
        assert_eq!(status["microphone"], false);
        assert_eq!(status["systemAudio"], true);
    }
}
