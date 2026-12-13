use std::{
    ffi::{c_char, c_int, c_uint, c_void, CStr, CString},
    os::unix::ffi::OsStrExt,
    path::Path,
    ptr::{self, NonNull},
    sync::OnceLock,
    time::Duration,
};

// WebKitGTK already uses these system libraries. Link to their runtime SONAMEs
// so building the recorder also works without the development symlinks.
#[link(
    name = "libgstreamer-1.0.so.0",
    kind = "dylib",
    modifiers = "+verbatim"
)]
extern "C" {
    fn gst_init_check(
        argc: *mut c_int,
        argv: *mut *mut *mut c_char,
        error: *mut *mut GError,
    ) -> c_int;
    fn gst_element_factory_find(name: *const c_char) -> *mut c_void;
    fn gst_parse_launch(description: *const c_char, error: *mut *mut GError) -> *mut c_void;
    fn gst_parse_bin_from_description(
        description: *const c_char,
        ghost_unlinked_pads: c_int,
        error: *mut *mut GError,
    ) -> *mut c_void;
    fn gst_bin_add(bin: *mut c_void, element: *mut c_void) -> c_int;
    fn gst_bin_remove(bin: *mut c_void, element: *mut c_void) -> c_int;
    fn gst_bin_get_by_name(bin: *mut c_void, name: *const c_char) -> *mut c_void;
    fn gst_element_get_static_pad(element: *mut c_void, name: *const c_char) -> *mut c_void;
    fn gst_element_request_pad_simple(element: *mut c_void, name: *const c_char) -> *mut c_void;
    fn gst_element_release_request_pad(element: *mut c_void, pad: *mut c_void);
    fn gst_pad_link(src: *mut c_void, sink: *mut c_void) -> c_int;
    fn gst_pad_unlink(src: *mut c_void, sink: *mut c_void) -> c_int;
    fn gst_element_sync_state_with_parent(element: *mut c_void) -> c_int;
    fn gst_element_get_bus(element: *mut c_void) -> *mut c_void;
    fn gst_element_set_state(element: *mut c_void, state: c_int) -> c_int;
    fn gst_element_get_state(
        element: *mut c_void,
        state: *mut c_int,
        pending: *mut c_int,
        timeout: u64,
    ) -> c_int;
    fn gst_element_send_event(element: *mut c_void, event: *mut c_void) -> c_int;
    fn gst_event_new_eos() -> *mut c_void;
    fn gst_bus_timed_pop_filtered(bus: *mut c_void, timeout: u64, mask: c_uint) -> *mut GstMessage;
    fn gst_message_parse_error(
        message: *mut GstMessage,
        error: *mut *mut GError,
        debug: *mut *mut c_char,
    );
    fn gst_message_unref(message: *mut GstMessage);
    fn gst_object_ref_sink(object: *mut c_void) -> *mut c_void;
    fn gst_object_has_as_ancestor(object: *mut c_void, ancestor: *mut c_void) -> c_int;
    fn gst_object_unref(object: *mut c_void);
}

#[link(name = "libgobject-2.0.so.0", kind = "dylib", modifiers = "+verbatim")]
extern "C" {
    fn g_object_set(object: *mut c_void, property: *const c_char, ...);
}

#[link(name = "libglib-2.0.so.0", kind = "dylib", modifiers = "+verbatim")]
extern "C" {
    fn g_error_free(error: *mut GError);
}

#[repr(C)]
struct GError {
    domain: c_uint,
    code: c_int,
    message: *const c_char,
}

// Public fields of GstMessage and its GstMiniObject header. The C API exposes
// the message type and source as macros over these fields.
#[repr(C)]
struct GstMiniObject {
    type_id: usize,
    refcount: c_int,
    lockstate: c_int,
    flags: c_uint,
    copy: *const c_void,
    dispose: *const c_void,
    free: *const c_void,
    private_uint: c_uint,
    private_pointer: *mut c_void,
}

#[repr(C)]
struct GstMessage {
    header: GstMiniObject,
    kind: c_uint,
    timestamp: u64,
    source: *mut c_void,
}

const NULL: c_int = 1;
const PAUSED: c_int = 3;
const PLAYING: c_int = 4;
const FAILURE: c_int = 0;
const EOS: c_uint = 1 << 0;
const ERROR: c_uint = 1 << 1;

fn take_error(error: *mut GError) -> String {
    if error.is_null() {
        return "erro desconhecido".into();
    }
    // GStreamer transfers the GError and owns its NUL-terminated message.
    unsafe {
        let message = CStr::from_ptr((*error).message)
            .to_string_lossy()
            .into_owned();
        g_error_free(error);
        message
    }
}

struct Object(NonNull<c_void>);

impl Object {
    fn as_ptr(&self) -> *mut c_void {
        self.0.as_ptr()
    }
}

impl Drop for Object {
    fn drop(&mut self) {
        unsafe { gst_object_unref(self.0.as_ptr()) };
    }
}

pub(super) fn check_plugins(wayland: bool) -> Result<bool, String> {
    static INIT: OnceLock<Result<(), String>> = OnceLock::new();
    INIT.get_or_init(|| {
        let mut error = ptr::null_mut();
        if unsafe { gst_init_check(ptr::null_mut(), ptr::null_mut(), &mut error) } == 0 {
            return Err(format!(
                "Falha ao inicializar o GStreamer: {}",
                take_error(error)
            ));
        }
        Ok(())
    })
    .clone()?;
    let mut plugins = vec![
        c"filesink",
        c"queue",
        c"capsfilter",
        c"videoconvert",
        c"videoscale",
        c"videorate",
        c"vp8enc",
        c"webmmux",
    ];
    if wayland {
        plugins.extend([c"pipewiresrc", c"videocrop"]);
    } else {
        plugins.push(c"ximagesrc");
    }
    for name in plugins {
        if !has_plugin(name) {
            return Err(format!("Gravação indisponível: o componente {} do GStreamer não está disponível no sistema.", name.to_string_lossy()));
        }
    }
    Ok([
        c"pulsesrc",
        c"audiotestsrc",
        c"audiomixer",
        c"audioconvert",
        c"audioresample",
        c"opusenc",
    ]
    .into_iter()
    .all(has_plugin))
}

fn has_plugin(name: &CStr) -> bool {
    NonNull::new(unsafe { gst_element_factory_find(name.as_ptr()) })
        .map(Object)
        .is_some()
}

#[derive(Clone, Copy)]
pub(super) enum AudioSource {
    Microphone,
    System,
}

impl AudioSource {
    pub(super) const ALL: [Self; 2] = [Self::Microphone, Self::System];

    pub(super) fn label(self) -> &'static str {
        match self {
            Self::Microphone => "microfone",
            Self::System => "som do computador",
        }
    }
}

struct AudioInput {
    bin: Object,
    output: Object,
    mixer_pad: Option<Object>,
}

struct Audio {
    mixer: Object,
    inputs: [AudioInput; 2],
}

impl AudioInput {
    fn new(source: AudioSource) -> Result<Self, String> {
        Self::parse(match source {
            AudioSource::Microphone => c"pulsesrc provide-clock=false ! audioconvert ! audioresample ! audio/x-raw,rate=48000,channels=2 ! queue",
            AudioSource::System => c"pulsesrc device=@DEFAULT_MONITOR@ provide-clock=false ! audioconvert ! audioresample ! audio/x-raw,rate=48000,channels=2 ! queue",
        })
    }

    fn parse(description: &CStr) -> Result<Self, String> {
        let mut error = ptr::null_mut();
        unsafe {
            let bin = NonNull::new(gst_parse_bin_from_description(
                description.as_ptr(),
                1,
                &mut error,
            ))
            .map(|bin| {
                gst_object_ref_sink(bin.as_ptr());
                Object(bin)
            });
            if !error.is_null() {
                return Err(take_error(error));
            }
            let bin = bin.ok_or("Não foi possível preparar a entrada de áudio.")?;
            let output = NonNull::new(gst_element_get_static_pad(bin.as_ptr(), c"src".as_ptr()))
                .map(Object)
                .ok_or("Saída da entrada de áudio indisponível.")?;
            Ok(Self {
                bin,
                output,
                mixer_pad: None,
            })
        }
    }

    fn connect(&mut self, pipeline: &Object, mixer: &Object) -> Result<(), String> {
        unsafe {
            if gst_bin_add(pipeline.as_ptr(), self.bin.as_ptr()) == 0 {
                return Err("Não foi possível adicionar a entrada de áudio.".into());
            }
            let result = (|| {
                let pad = NonNull::new(gst_element_request_pad_simple(
                    mixer.as_ptr(),
                    c"sink_%u".as_ptr(),
                ))
                .map(Object)
                .ok_or("Entrada do mixer de áudio indisponível.")?;
                let linked = gst_pad_link(self.output.as_ptr(), pad.as_ptr()) == 0;
                self.mixer_pad = Some(pad);
                if !linked || gst_element_sync_state_with_parent(self.bin.as_ptr()) == 0 {
                    return Err("Não foi possível conectar a entrada de áudio.");
                }
                Ok(())
            })();
            if result.is_err() {
                self.disconnect(pipeline, mixer);
            }
            result.map_err(str::to_owned)
        }
    }

    fn disconnect(&mut self, pipeline: &Object, mixer: &Object) {
        unsafe {
            gst_element_set_state(self.bin.as_ptr(), NULL);
            if let Some(pad) = self.mixer_pad.take() {
                gst_pad_unlink(self.output.as_ptr(), pad.as_ptr());
                gst_element_release_request_pad(mixer.as_ptr(), pad.as_ptr());
            }
            gst_bin_remove(pipeline.as_ptr(), self.bin.as_ptr());
        }
    }
}

pub(super) enum Event {
    Ended,
    AudioFailed(AudioSource, String),
}

pub(super) struct Pipeline {
    element: Object,
    bus: Object,
    audio: Option<Audio>,
}

impl Pipeline {
    pub(super) fn new(description: &str, pending: &Path) -> Result<Self, String> {
        let description = CString::new(description).map_err(|error| error.to_string())?;
        let location =
            CString::new(pending.as_os_str().as_bytes()).map_err(|error| error.to_string())?;
        let mut error = ptr::null_mut();
        // The description contains only program constants and validated numbers.
        // Set the filename directly so it is never interpreted as pipeline syntax.
        unsafe {
            let element =
                NonNull::new(gst_parse_launch(description.as_ptr(), &mut error)).map(Object);
            if !error.is_null() {
                return Err(format!(
                    "Falha ao configurar a gravação: {}",
                    take_error(error)
                ));
            }
            let element = element.ok_or("O GStreamer não conseguiu configurar a gravação.")?;
            let sink = NonNull::new(gst_bin_get_by_name(element.0.as_ptr(), c"output".as_ptr()))
                .map(Object)
                .ok_or("Saída de vídeo indisponível.")?;
            g_object_set(
                sink.0.as_ptr(),
                c"location".as_ptr(),
                location.as_ptr(),
                ptr::null::<c_char>(),
            );
            let bus = NonNull::new(gst_element_get_bus(element.0.as_ptr()))
                .map(Object)
                .ok_or("Canal de eventos de gravação indisponível.")?;
            let audio = NonNull::new(gst_bin_get_by_name(element.as_ptr(), c"audio_mix".as_ptr()))
                .map(|mixer| -> Result<Audio, String> {
                    Ok(Audio {
                        mixer: Object(mixer),
                        inputs: [
                            AudioInput::new(AudioSource::Microphone)?,
                            AudioInput::new(AudioSource::System)?,
                        ],
                    })
                })
                .transpose()?;
            Ok(Self {
                element,
                bus,
                audio,
            })
        }
    }

    pub(super) fn set_audio(&mut self, source: AudioSource, enabled: bool) -> Result<(), String> {
        if let Some(audio) = &mut self.audio {
            let input = &mut audio.inputs[source as usize];
            match (enabled, input.mixer_pad.is_some()) {
                (true, false) => input.connect(&self.element, &audio.mixer)?,
                (false, true) => input.disconnect(&self.element, &audio.mixer),
                _ => {}
            }
        }
        Ok(())
    }

    pub(super) fn play(&self) -> Result<(), String> {
        self.set_state(PLAYING)
    }

    pub(super) fn pause(&self) -> Result<(), String> {
        self.set_state(PAUSED)
    }

    fn set_state(&self, state: c_int) -> Result<(), String> {
        if unsafe { gst_element_set_state(self.element.0.as_ptr(), state) } == FAILURE {
            self.poll(Duration::ZERO)?;
            return Err("O GStreamer não conseguiu mudar o estado da gravação.".into());
        }
        Ok(())
    }

    pub(super) fn started(&self) -> Result<bool, String> {
        let mut state = NULL;
        let result = unsafe {
            gst_element_get_state(self.element.0.as_ptr(), &mut state, ptr::null_mut(), 0)
        };
        if matches!(self.poll(Duration::ZERO)?, Some(Event::Ended)) || result == FAILURE {
            return Err("A fonte de vídeo foi encerrada durante a preparação.".into());
        }
        Ok(state == PLAYING)
    }

    /// A muxed file is ready only after EOS.
    pub(super) fn poll(&self, timeout: Duration) -> Result<Option<Event>, String> {
        unsafe {
            let message = gst_bus_timed_pop_filtered(
                self.bus.0.as_ptr(),
                timeout.as_nanos() as u64,
                EOS | ERROR,
            );
            if message.is_null() {
                return Ok(None);
            }
            if (*message).kind == EOS {
                gst_message_unref(message);
                return Ok(Some(Event::Ended));
            }
            let mut error = ptr::null_mut();
            gst_message_parse_error(message, &mut error, ptr::null_mut());
            let origin = (*message).source;
            let audio = self.audio.as_ref().and_then(|audio| {
                AudioSource::ALL.into_iter().find(|&source| {
                    let bin = audio.inputs[source as usize].bin.as_ptr();
                    !origin.is_null()
                        && (origin == bin || gst_object_has_as_ancestor(origin, bin) != 0)
                })
            });
            gst_message_unref(message);
            let message = take_error(error);
            if let Some(source) = audio {
                return Ok(Some(Event::AudioFailed(source, message)));
            }
            Err(format!("Falha na gravação: {message}"))
        }
    }

    pub(super) fn finish(&mut self) -> Result<(), String> {
        if unsafe { gst_element_send_event(self.element.0.as_ptr(), gst_event_new_eos()) } == 0 {
            self.poll(Duration::ZERO)?;
            return Err("O GStreamer não conseguiu finalizar o vídeo.".into());
        }
        let deadline = std::time::Instant::now() + Duration::from_secs(8);
        loop {
            match self.poll(deadline.saturating_duration_since(std::time::Instant::now()))? {
                Some(Event::Ended) => return Ok(()),
                Some(Event::AudioFailed(source, _)) => self.set_audio(source, false)?,
                None => return Err("O tempo para finalizar o vídeo expirou.".into()),
            }
        }
    }
}

impl Drop for Pipeline {
    fn drop(&mut self) {
        unsafe { gst_element_set_state(self.element.0.as_ptr(), NULL) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{thread, time::Instant};

    #[test]
    #[ignore = "requires the system GStreamer base and good plugins"]
    fn enables_disables_and_recovers_audio_while_the_webm_keeps_recording() {
        assert!(check_plugins(false).unwrap());
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("audio.webm");
        let mut pipeline = Pipeline::new(
            "videotestsrc is-live=true ! video/x-raw,width=128,height=96 ! vp8enc ! queue ! mux. \
             audiotestsrc is-live=true wave=silence ! audiomixer name=audio_mix ignore-inactive-pads=true \
             ! audioconvert ! opusenc ! queue ! mux. webmmux name=mux ! filesink name=output",
            &path,
        ).unwrap();
        let audio = pipeline.audio.as_mut().unwrap();
        audio.inputs[AudioSource::Microphone as usize] =
            AudioInput::parse(c"audiotestsrc is-live=true ! queue").unwrap();
        audio.inputs[AudioSource::System as usize] =
            AudioInput::parse(c"audiotestsrc is-live=true ! identity error-after=3 ! queue")
                .unwrap();

        pipeline.play().unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while !pipeline.started().unwrap() {
            assert!(Instant::now() < deadline);
            thread::sleep(Duration::from_millis(20));
        }
        for enabled in [true, false, true] {
            pipeline
                .set_audio(AudioSource::Microphone, enabled)
                .unwrap();
            assert!(pipeline.poll(Duration::from_millis(120)).unwrap().is_none());
        }
        pipeline.set_audio(AudioSource::System, true).unwrap();
        assert!(matches!(
            pipeline.poll(Duration::from_secs(3)).unwrap(),
            Some(Event::AudioFailed(AudioSource::System, _))
        ));
        pipeline.set_audio(AudioSource::System, false).unwrap();
        let deadline = Instant::now() + Duration::from_millis(150);
        loop {
            match pipeline
                .poll(deadline.saturating_duration_since(Instant::now()))
                .unwrap()
            {
                Some(Event::AudioFailed(AudioSource::System, _)) => continue,
                None => break,
                _ => panic!("a gravação terminou junto com a entrada de áudio"),
            }
        }
        pipeline.pause().unwrap();
        pipeline.play().unwrap();
        pipeline.finish().unwrap();
        drop(pipeline);
        let webm = std::fs::read(path).unwrap();
        assert!(webm.windows(5).any(|bytes| bytes == b"V_VP8"));
        assert!(webm.windows(6).any(|bytes| bytes == b"A_OPUS"));
    }
}
