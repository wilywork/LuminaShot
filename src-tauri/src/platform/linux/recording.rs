mod mutter;
mod pipeline;
mod source;
mod visuals;

use std::{
    fs,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::{
    commands::overlay::{is_capture_overlay_window, linux_is_wayland_session},
    models::CaptureViewport,
    platform::{default_recording_countdown_seconds, MAX_RECORDING_COUNTDOWN_SECONDS},
    state::AppState,
};

use pipeline::{check_plugins, AudioSource, Event, Pipeline};
use source::Source;
use visuals::{Outline, Region};

const WINDOW_LABEL: &str = "screen-recording";
const PANEL_WIDTH: f64 = 224.0;
const PANEL_HEIGHT: f64 = 36.0;
const POLL: Duration = Duration::from_millis(40);

#[link(name = "libX11.so.6", kind = "dylib", modifiers = "+verbatim")]
extern "C" {
    fn XInitThreads() -> std::ffi::c_int;
}

pub(crate) fn initialize_x11() {
    // ximagesrc uses its own Xlib connection on a GStreamer streaming thread.
    // Xlib must be initialized for this before Tauri starts GTK.
    if !linux_is_wayland_session() {
        unsafe { XInitThreads() };
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RecordingRequest {
    capture_id: String,
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    #[serde(default)]
    quality: Quality,
    #[serde(default = "default_fps")]
    fps: u32,
    #[serde(default = "default_recording_countdown_seconds")]
    countdown_seconds: u8,
    #[serde(default)]
    microphone: bool,
    #[serde(default)]
    system_audio: bool,
}

fn default_fps() -> u32 {
    30
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Quality {
    Compact,
    #[default]
    Balanced,
    High,
}

impl Quality {
    fn video_settings(self, width: u32, height: u32, fps: u32) -> (u32, u32, u32) {
        let (long, short, numerator, limit) = match self {
            Self::Compact => (1920.0, 1080.0, 2, 3_000_000),
            Self::Balanced => (2560.0, 1440.0, 3, 6_000_000),
            Self::High => (3840.0, 2160.0, 4, 14_000_000),
        };
        let (width, height) = (f64::from(width), f64::from(height));
        let scale = (long / width.max(height))
            .min(short / width.min(height))
            .min(1.0);
        let width = ((width * scale).round() as u32 & !1).max(2);
        let height = ((height * scale).round() as u32 & !1).max(2);
        let bitrate = (u64::from(width) * u64::from(height) * numerator * u64::from(fps) / 60)
            .clamp(240_000, limit) as u32;
        (width, height, bitrate)
    }
}

#[derive(Clone, Copy, Serialize)]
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
    elapsed_ms: u64,
    message: Option<String>,
    audio_warning: Option<String>,
    region: Option<CaptureViewport>,
    path: Option<String>,
    size_bytes: Option<u64>,
    microphone: bool,
    system_audio: bool,
    audio_controls: bool,
}

impl RecordingStatus {
    fn done(&self) -> bool {
        matches!(self.phase, Phase::Saved | Phase::Cancelled | Phase::Failed)
    }

    fn audio(&mut self, source: AudioSource) -> &mut bool {
        match source {
            AudioSource::Microphone => &mut self.microphone,
            AudioSource::System => &mut self.system_audio,
        }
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

struct Starting<'a>(&'a AtomicBool);

impl Drop for Starting<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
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
    if request.width < 64 || request.height < 64 {
        return Err("Selecione uma área de pelo menos 64 × 64 pixels.".into());
    }
    let app = window.app_handle();
    let recorder = app.state::<Recorder>();
    if recorder.starting.swap(true, Ordering::AcqRel) {
        return Err("Uma gravação já está sendo iniciada.".into());
    }
    let _starting = Starting(&recorder.starting);
    let panel_exists = app.get_webview_window(WINDOW_LABEL).is_some();
    {
        let mut session = recorder.session.lock().unwrap();
        if !panel_exists
            && session
                .as_ref()
                .is_some_and(|session| session.worker.is_finished())
        {
            session.take();
        }
        if panel_exists || session.is_some() {
            return Err(
                "Finalize ou feche o painel da gravação anterior para começar outra.".into(),
            );
        }
    }

    let workspace = {
        let state = app.state::<AppState>();
        let capture = state.latest_workspace_capture.lock().unwrap();
        let capture = capture
            .as_ref()
            .filter(|capture| capture.id == request.capture_id)
            .ok_or("Abra uma nova seleção para gravar.")?;
        CaptureViewport {
            x: capture.virtual_x,
            y: capture.virtual_y,
            width: capture.width,
            height: capture.height,
        }
    };
    let area = CaptureViewport {
        x: request
            .x
            .checked_sub(workspace.x)
            .ok_or("Coordenadas de seleção inválidas.")?,
        y: request
            .y
            .checked_sub(workspace.y)
            .ok_or("Coordenadas de seleção inválidas.")?,
        width: request.width,
        height: request.height,
    };
    let wayland = linux_is_wayland_session();
    let restore_token_dir = app
        .path()
        .app_local_data_dir()
        .ok()
        .map(|directory| directory.join("screencast-permissions"));
    let (send, mut receive) = tauri::async_runtime::channel(1);
    app.run_on_main_thread(move || {
        let _ = send.try_send(Source::resolve(
            wayland,
            workspace,
            area,
            restore_token_dir.as_deref(),
        ));
    })
    .map_err(|error| error.to_string())?;
    let source = receive
        .recv()
        .await
        .ok_or("A seleção de área foi encerrada.")??;
    let (source, region, audio_controls) = tauri::async_runtime::spawn_blocking(move || {
        let audio_controls = check_plugins(wayland)?;
        let region = match Region::resolve(&source) {
            Ok(region) => Some(region),
            Err(error) => {
                eprintln!("[LuminaShot][linux-recording] contorno indisponível: {error}");
                None
            }
        };
        Ok::<_, String>((source, region, audio_controls))
    })
    .await
    .map_err(|error| error.to_string())??;

    let directory = app
        .path()
        .video_dir()
        .or_else(|_| app.path().home_dir().map(|home| home.join("Videos")))
        .map_err(|error| format!("Pasta de vídeos indisponível: {error}"))?
        .join("LuminaShot");
    fs::create_dir_all(&directory)
        .map_err(|error| format!("Falha ao preparar a pasta de vídeos: {error}"))?;
    let pending = tempfile::Builder::new()
        .prefix(".luminashot-gravando-")
        .suffix(".webm")
        .tempfile_in(&directory)
        .map_err(|error| format!("Falha ao criar o arquivo de gravação: {error}"))?
        .into_temp_path();

    let panel = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL,
        WebviewUrl::App("index.html?recording=1".into()),
    )
    .title(crate::service_mode::localize("Gravação · LuminaShot", "Recording · LuminaShot"))
    .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
    // GTK's non-resizable windows use the webview's natural height (200 px).
    .min_inner_size(PANEL_WIDTH, PANEL_HEIGHT)
    .max_inner_size(PANEL_WIDTH, 216.0)
    .decorations(false)
    .shadow(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
    .build()
    .map_err(|error| format!("Falha ao abrir o painel de gravação: {error}"))?;
    let status = Arc::new(Mutex::new(RecordingStatus {
        phase: Phase::Starting,
        countdown: None,
        elapsed_ms: 0,
        message: None,
        audio_warning: (!audio_controls && (request.microphone || request.system_audio)).then(
            || {
                "Gravando sem áudio. Os componentes de áudio do GStreamer estão indisponíveis."
                    .into()
            },
        ),
        region: region.map(Region::viewport),
        path: None,
        size_bytes: None,
        microphone: audio_controls && request.microphone,
        system_audio: audio_controls && request.system_audio,
        audio_controls,
    }));
    let (commands, input) = mpsc::channel();
    let (close_commands, close_status, panel_app) = (commands.clone(), status.clone(), app.clone());
    panel.on_window_event(move |event| match event {
        WindowEvent::CloseRequested { api, .. } if !close_status.lock().unwrap().done() => {
            api.prevent_close();
            let _ = close_commands.send(RecordingAction::Finish);
        }
        WindowEvent::Destroyed => {
            let _ = close_commands.send(RecordingAction::Finish);
            let recorder = panel_app.state::<Recorder>();
            let mut session = recorder.session.lock().unwrap();
            if session.as_ref().is_some_and(|s| {
                Arc::ptr_eq(&s.status, &close_status) && s.status.lock().unwrap().done()
            }) {
                session.take();
            }
        }
        _ => {}
    });

    let hidden = match show_panel(&panel, region, wayland).await {
        Ok(hidden) => hidden,
        Err(error) => {
            let _ = panel.destroy();
            return Err(error);
        }
    };
    let worker_status = status.clone();
    let worker = thread::Builder::new()
        .name("luminashot-recording".into())
        .spawn(move || {
            let result = record(
                &source,
                &request,
                region,
                audio_controls,
                &worker_status,
                &input,
                &pending,
            )
            .and_then(|finished| {
                if finished {
                    save_recording(pending, &directory).map(Some)
                } else {
                    Ok(None)
                }
            });
            let mut status = worker_status.lock().unwrap();
            status.countdown = None;
            status.message = None;
            status.microphone = false;
            status.system_audio = false;
            match result {
                Ok(Some((path, size))) => {
                    status.phase = Phase::Saved;
                    status.path = Some(path);
                    status.size_bytes = Some(size);
                }
                Ok(None) => status.phase = Phase::Cancelled,
                Err(error) => {
                    status.phase = Phase::Failed;
                    status.message = Some(error);
                }
            }
        });
    match worker {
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
            for overlay in hidden {
                let _ = overlay.show();
            }
            let _ = window.set_focus();
            Err(format!("Falha ao iniciar a gravação: {error}"))
        }
    }
}

async fn show_panel(
    panel: &WebviewWindow,
    region: Option<Region>,
    wayland: bool,
) -> Result<Vec<WebviewWindow>, String> {
    let app = panel.app_handle().clone();
    let controls = panel.clone();
    let (send, mut receive) = tauri::async_runtime::channel(1);
    panel
        .run_on_main_thread(move || {
            let mut hidden = Vec::new();
            let result = (|| {
                if let Some(region) = region {
                    position_panel(&controls, region, wayland);
                }
                for overlay in app
                    .webview_windows()
                    .into_values()
                    .filter(|window| is_capture_overlay_window(window.label()))
                {
                    if overlay.is_visible()? {
                        overlay.hide()?;
                        hidden.push(overlay);
                    }
                }
                controls.show()
            })();
            if result.is_err() {
                for overlay in &hidden {
                    let _ = overlay.show();
                }
            }
            let _ = send.try_send(result.map(|()| hidden));
        })
        .map_err(|error| error.to_string())?;
    receive
        .recv()
        .await
        .ok_or("O painel de gravação foi encerrado.")?
        .map_err(|error| format!("Falha ao mostrar o painel de gravação: {error}"))
}

fn position_panel(panel: &WebviewWindow, region: Region, wayland: bool) {
    use gtk::prelude::{GtkWindowExt, WidgetExt};

    let Ok(window) = panel.gtk_window() else {
        return;
    };
    if wayland {
        // Native Wayland toplevels cannot be placed at a desktop coordinate.
        // Only the controls use the same XWayland display as the outline.
        let Ok(name) = std::env::var("DISPLAY") else {
            return;
        };
        if window.display().name() != name {
            let display = gdk::DisplayManager::get()
                .list_displays()
                .into_iter()
                .find(|display| !display.is_closed() && display.name() == name)
                .or_else(|| gdk::Display::open(&name));
            let Some(display) = display else {
                return;
            };
            window.set_screen(&display.default_screen());
        }
    }
    window.set_keep_above(true);
    region.place_panel(&window, PANEL_WIDTH as i32, PANEL_HEIGHT as i32);
}

fn panel_recorder(window: &WebviewWindow) -> Result<tauri::State<'_, Recorder>, String> {
    if window.label() != WINDOW_LABEL {
        return Err("Controle disponível no painel de gravação.".into());
    }
    Ok(window.state::<Recorder>())
}

#[tauri::command]
pub(crate) fn screen_recording_status(
    window: WebviewWindow,
) -> Result<Option<RecordingStatus>, String> {
    let recorder = panel_recorder(&window)?;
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
    let recorder = panel_recorder(&window)?;
    let session = recorder.session.lock().unwrap();
    let session = session.as_ref().ok_or("Sessão de gravação indisponível.")?;
    let mut status = session.status.lock().unwrap();
    if status.done() || matches!(status.phase, Phase::Saving) {
        return Ok(());
    }
    let source = match action {
        RecordingAction::ToggleMicrophone => Some(AudioSource::Microphone),
        RecordingAction::ToggleSystemAudio => Some(AudioSource::System),
        _ => None,
    };
    if let Some(source) = source {
        if status.audio_controls {
            let enabled = status.audio(source);
            *enabled = !*enabled;
            status.audio_warning = None;
        }
        return Ok(());
    }
    session
        .commands
        .send(action)
        .map_err(|_| "A gravação já foi encerrada.".into())
}

fn countdown(
    status: &Mutex<RecordingStatus>,
    input: &mpsc::Receiver<RecordingAction>,
    duration_seconds: u8,
) -> bool {
    for second in (1..=duration_seconds).rev() {
        {
            let mut status = status.lock().unwrap();
            status.phase = Phase::Countdown;
            status.message = None;
            status.countdown = Some(second);
        }
        let deadline = Instant::now() + Duration::from_secs(1);
        loop {
            match input.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(RecordingAction::Finish) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                    return false
                }
                Err(mpsc::RecvTimeoutError::Timeout) => break,
                _ => {}
            }
        }
    }
    true
}

fn pipeline_description(video: &str, request: &RecordingRequest, fps: u32, audio: bool) -> String {
    let (width, height, bitrate) =
        request
            .quality
            .video_settings(request.width, request.height, fps);
    let threads = thread::available_parallelism().map_or(1, |n| n.get().min(8));
    let mut description = format!(
        "{video} ! videorate ! videoconvert ! videoscale add-borders=false \
         ! video/x-raw,format=I420,width={width},height={height},framerate={fps}/1,pixel-aspect-ratio=1/1 \
         ! vp8enc deadline=1 cpu-used=8 threads={threads} target-bitrate={bitrate} keyframe-max-dist={} \
         ! queue ! mux. webmmux name=mux ! filesink name=output",
        fps * 2,
    );
    if audio {
        // Keep the WebM audio track stable while sources are connected and
        // disconnected. Only the silent source runs with both controls off.
        description.push_str(
            " audiotestsrc is-live=true wave=silence ! audio/x-raw,rate=48000,channels=2 \
             ! audiomixer name=audio_mix ignore-inactive-pads=true \
             ! opusenc bitrate=128000 ! queue ! mux.",
        );
    }
    description
}

fn record(
    source: &Source,
    request: &RecordingRequest,
    region: Option<Region>,
    audio_controls: bool,
    status: &Mutex<RecordingStatus>,
    input: &mpsc::Receiver<RecordingAction>,
    pending: &Path,
) -> Result<bool, String> {
    let fps = request.fps.clamp(24, 60);
    // Keep the Wayland session and its PipeWire connection alive until the pipeline stops.
    let Some((video, _stream)) = source.open(input, fps)? else {
        return Ok(false);
    };
    let mut pipeline = Pipeline::new(
        &pipeline_description(&video, request, fps, audio_controls),
        pending,
    )?;
    let outline = region.and_then(|region| match Outline::show(region) {
        Ok(outline) => Some(outline),
        Err(error) => {
            eprintln!("[LuminaShot][linux-recording] contorno indisponível: {error}");
            None
        }
    });
    if !countdown(
        status,
        input,
        request
            .countdown_seconds
            .min(MAX_RECORDING_COUNTDOWN_SECONDS),
    ) {
        return Ok(false);
    }
    {
        let mut status = status.lock().unwrap();
        status.phase = Phase::Starting;
        status.countdown = None;
    }
    pipeline.play()?;
    let startup_deadline = Instant::now() + Duration::from_secs(8);
    while !pipeline.started()? {
        if Instant::now() >= startup_deadline {
            return Err("O tempo para iniciar a gravação expirou.".into());
        }
        match input.recv_timeout(POLL) {
            Ok(RecordingAction::Finish) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                return Ok(false)
            }
            _ => {}
        }
    }
    status.lock().unwrap().phase = Phase::Recording;
    let mut running_since = Some(Instant::now());
    let mut elapsed = Duration::ZERO;
    loop {
        match pipeline.poll(Duration::ZERO)? {
            Some(Event::Ended) => return Ok(true),
            Some(Event::AudioFailed(source, error)) => {
                pipeline.set_audio(source, false)?;
                report_audio_failure(status, source, &error);
            }
            None => {}
        }
        if running_since.is_some() && audio_controls {
            for source in AudioSource::ALL {
                let enabled = *status.lock().unwrap().audio(source);
                if let Err(error) = pipeline.set_audio(source, enabled) {
                    report_audio_failure(status, source, &error);
                }
            }
        }
        match input.recv_timeout(POLL) {
            Ok(RecordingAction::Pause) if running_since.is_some() => {
                for source in AudioSource::ALL {
                    pipeline.set_audio(source, false)?;
                }
                pipeline.pause()?;
                elapsed += running_since.take().unwrap().elapsed();
                status.lock().unwrap().phase = Phase::Paused;
                if let Some(outline) = &outline {
                    outline.set_paused(true);
                }
            }
            Ok(RecordingAction::Resume) if running_since.is_none() => {
                pipeline.play()?;
                running_since = Some(Instant::now());
                status.lock().unwrap().phase = Phase::Recording;
                if let Some(outline) = &outline {
                    outline.set_paused(false);
                }
            }
            Ok(RecordingAction::Finish) | Err(mpsc::RecvTimeoutError::Disconnected) => {
                drop(outline);
                status.lock().unwrap().phase = Phase::Saving;
                if running_since.is_none() {
                    pipeline.play()?;
                }
                pipeline.finish()?;
                return Ok(true);
            }
            _ => {}
        }
        let total = elapsed + running_since.map_or(Duration::ZERO, |start| start.elapsed());
        status.lock().unwrap().elapsed_ms = total.as_millis() as u64;
    }
}

fn report_audio_failure(status: &Mutex<RecordingStatus>, source: AudioSource, error: &str) {
    let label = source.label();
    eprintln!("[LuminaShot][linux-recording] {label}: {error}");
    let mut status = status.lock().unwrap();
    *status.audio(source) = false;
    status.audio_warning = Some(format!("Não foi possível gravar o {label}."));
}

fn save_recording(pending: tempfile::TempPath, directory: &Path) -> Result<(String, u64), String> {
    let size = fs::metadata(&pending)
        .map_err(|error| format!("Falha ao ler o vídeo gravado: {error}"))?
        .len();
    if size == 0 {
        return Err("A gravação não gerou um vídeo.".into());
    }
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let path = directory.join(format!("luminashot-gravacao-{timestamp}.webm"));
    pending
        .persist_noclobber(&path)
        .map_err(|error| format!("Falha ao publicar o vídeo: {error}"))?;
    Ok((path.to_string_lossy().into_owned(), size))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quality_caps_both_orientations_and_rounds_dimensions_for_i420() {
        assert_eq!(
            Quality::Balanced.video_settings(3840, 2160, 30),
            (2560, 1440, 5_529_600)
        );
        assert_eq!(
            Quality::Balanced.video_settings(2160, 3840, 30),
            (1440, 2560, 5_529_600)
        );
        assert_eq!(
            Quality::Compact.video_settings(661, 211, 24),
            (660, 210, 240_000)
        );
    }

    #[test]
    #[ignore = "requires the system GStreamer base and good plugins"]
    fn finalizes_a_webm_from_a_live_test_source() {
        check_plugins(false).unwrap();
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("vídeo ! teste.webm");
        let request = RecordingRequest {
            capture_id: String::new(),
            x: 0,
            y: 0,
            width: 320,
            height: 240,
            quality: Quality::Balanced,
            fps: 30,
            countdown_seconds: 3,
            microphone: false,
            system_audio: false,
        };
        let mut pipeline = Pipeline::new(
            &pipeline_description("videotestsrc is-live=true", &request, request.fps, false),
            &path,
        )
        .unwrap();
        pipeline.play().unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !pipeline.started().unwrap() {
            assert!(
                Instant::now() < deadline,
                "the live test source never started"
            );
            thread::sleep(POLL);
        }
        thread::sleep(Duration::from_millis(200));
        pipeline.pause().unwrap();
        pipeline.play().unwrap();
        pipeline.finish().unwrap();
        drop(pipeline);
        let data = fs::read(path).unwrap();
        assert!(data.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]));
        assert!(data.windows(5).any(|bytes| bytes == b"V_VP8"));
    }
}
