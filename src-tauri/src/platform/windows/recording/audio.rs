use std::{collections::VecDeque, ptr, slice, sync::mpsc, thread, time::Duration};

use serde::{Deserialize, Serialize};
use windows::{
    core::Result,
    Win32::{
        Media::Audio::{
            eCapture, eConsole, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
            MMDeviceEnumerator, AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR,
            AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
            AUDCLNT_STREAMFLAGS_LOOPBACK, AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, WAVEFORMATEX,
            WAVE_FORMAT_PCM,
        },
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
            },
            Performance::{QueryPerformanceCounter, QueryPerformanceFrequency},
        },
    },
};

use super::encoder::{frames_to_ticks, AudioFrame, Encoder, SAMPLE_RATE, TICKS_PER_SECOND};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub(super) struct AudioSettings {
    pub microphone: bool,
    pub system_audio: bool,
}

#[derive(Clone, Copy, Debug)]
pub(super) enum AudioSource {
    Microphone,
    System,
}

impl AudioSettings {
    pub(super) fn toggle(&mut self, source: AudioSource) {
        match source {
            AudioSource::Microphone => self.microphone = !self.microphone,
            AudioSource::System => self.system_audio = !self.system_audio,
        }
    }
}

struct AudioCapture {
    endpoint: IAudioClient,
    capture: IAudioCaptureClient,
    channels: usize,
    last_packet_end: i64,
}

impl AudioCapture {
    fn prepare(source: AudioSource) -> Result<Self> {
        let (direction, channels, flags) = match source {
            AudioSource::Microphone => (eCapture, 1, 0),
            AudioSource::System => (eRender, 2, AUDCLNT_STREAMFLAGS_LOOPBACK),
        };
        let block_align = channels * 2;
        let format = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: channels,
            nSamplesPerSec: SAMPLE_RATE,
            nAvgBytesPerSec: SAMPLE_RATE * u32::from(block_align),
            nBlockAlign: block_align,
            wBitsPerSample: 16,
            cbSize: 0,
        };
        unsafe {
            let devices: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = devices.GetDefaultAudioEndpoint(direction, eConsole)?;
            let endpoint: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
            endpoint.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                flags
                    | AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM
                    | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                2_000_000,
                0,
                &format,
                None,
            )?;
            let capture = endpoint.GetService()?;
            Ok(Self {
                endpoint,
                capture,
                channels: usize::from(channels),
                last_packet_end: 0,
            })
        }
    }

    fn read(&mut self, now: i64, mut packet_ready: impl FnMut(i64, Vec<AudioFrame>)) -> Result<()> {
        unsafe {
            while self.capture.GetNextPacketSize()? > 0 {
                let mut data = ptr::null_mut();
                let mut frames = 0;
                let mut flags = 0;
                let mut position = 0;
                self.capture.GetBuffer(
                    &mut data,
                    &mut frames,
                    &mut flags,
                    None,
                    Some(&mut position),
                )?;
                if frames == 0 {
                    break;
                }

                let duration = frames_to_ticks(i64::from(frames));
                let expected = now - duration;
                let recorded =
                    if flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 != 0 || position == 0 {
                        if (expected - self.last_packet_end).abs() < 400_000 {
                            self.last_packet_end
                        } else {
                            expected
                        }
                    } else {
                        position as i64
                    };
                self.last_packet_end = recorded + duration;
                if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 == 0 && !data.is_null() {
                    let bytes = slice::from_raw_parts(data, frames as usize * self.channels * 2);
                    packet_ready(recorded, decode_pcm(bytes, self.channels));
                }
                self.capture.ReleaseBuffer(frames)?;
            }
        }
        Ok(())
    }
}

impl Drop for AudioCapture {
    fn drop(&mut self) {
        unsafe {
            let _ = self.endpoint.Stop();
        }
    }
}

fn decode_pcm(bytes: &[u8], channels: usize) -> Vec<AudioFrame> {
    bytes
        .chunks_exact(channels * 2)
        .map(|frame| {
            let left = i16::from_le_bytes([frame[0], frame[1]]);
            let right = if channels == 2 {
                i16::from_le_bytes([frame[2], frame[3]])
            } else {
                left
            };
            [left, right]
        })
        .collect()
}

struct AudioPacket {
    start: i64,
    frames: Vec<AudioFrame>,
}

impl AudioPacket {
    fn end(&self) -> i64 {
        self.start + self.frames.len() as i64
    }
}

enum CaptureEvent {
    Prepared,
    Started,
    Samples {
        recorded_at: i64,
        frames: Vec<AudioFrame>,
    },
    Failed(windows::core::Error),
}

enum CaptureCommand {
    Start,
    Pause,
}

struct Input {
    control: mpsc::Sender<CaptureCommand>,
    events: mpsc::Receiver<CaptureEvent>,
}

impl Input {
    fn prepare(source: AudioSource, frequency: i64) -> std::io::Result<Self> {
        let (control, commands) = mpsc::channel();
        let (output, events) = mpsc::sync_channel(64);
        // Activation can block on a cold or Bluetooth endpoint. Keep all of
        // WASAPI on its own thread so it cannot interrupt video frames.
        thread::Builder::new()
            .name(format!("luminashot-audio-{source:?}"))
            .spawn(move || {
                let result = (|| -> Result<()> {
                    unsafe {
                        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
                    }
                    let _com = scopeguard::guard((), |()| unsafe {
                        CoUninitialize();
                    });
                    let mut capture = AudioCapture::prepare(source)?;
                    if output.send(CaptureEvent::Prepared).is_err() {
                        return Ok(());
                    }
                    let mut running = false;
                    loop {
                        let mut command = if running {
                            match commands.recv_timeout(Duration::from_millis(10)) {
                                Ok(command) => command,
                                Err(mpsc::RecvTimeoutError::Timeout) => {
                                    capture.read(
                                        counter_time(frequency)?,
                                        |recorded_at, frames| {
                                            let _ = output.try_send(CaptureEvent::Samples {
                                                recorded_at,
                                                frames,
                                            });
                                        },
                                    )?;
                                    continue;
                                }
                                Err(mpsc::RecvTimeoutError::Disconnected) => return Ok(()),
                            }
                        } else {
                            match commands.recv() {
                                Ok(command) => command,
                                Err(_) => return Ok(()),
                            }
                        };
                        loop {
                            match commands.try_recv() {
                                Ok(newest) => command = newest,
                                Err(mpsc::TryRecvError::Empty) => break,
                                Err(mpsc::TryRecvError::Disconnected) => return Ok(()),
                            }
                        }
                        match command {
                            CaptureCommand::Start => {
                                if !running {
                                    unsafe {
                                        capture.endpoint.Start()?;
                                    }
                                }
                                running = true;
                                if output.send(CaptureEvent::Started).is_err() {
                                    return Ok(());
                                }
                            }
                            CaptureCommand::Pause if running => {
                                unsafe {
                                    capture.endpoint.Stop()?;
                                    capture.endpoint.Reset()?;
                                }
                                capture.last_packet_end = 0;
                                running = false;
                            }
                            CaptureCommand::Pause => {}
                        }
                    }
                })();
                if let Err(error) = result {
                    let _ = output.send(CaptureEvent::Failed(error));
                }
            })?;
        Ok(Self { control, events })
    }

    fn start(&self) {
        let _ = self.control.send(CaptureCommand::Start);
    }

    fn pause(&self) {
        let _ = self.control.send(CaptureCommand::Pause);
    }
}

struct Track {
    source: AudioSource,
    enabled: bool,
    capture: Option<Input>,
    pending: VecDeque<AudioPacket>,
    failed: bool,
    starting: bool,
    prepared: bool,
}

impl Track {
    fn new(source: AudioSource, enabled: bool) -> Self {
        Self {
            source,
            enabled,
            capture: None,
            pending: VecDeque::new(),
            failed: false,
            starting: false,
            prepared: false,
        }
    }

    fn prepare(&mut self, frequency: i64) {
        if self.enabled && self.capture.is_none() {
            match Input::prepare(self.source, frequency) {
                Ok(input) => {
                    self.capture = Some(input);
                    self.failed = false;
                    self.starting = true;
                    self.prepared = false;
                }
                Err(error) => self.fail(error),
            }
        }
    }

    fn fail(&mut self, error: impl std::fmt::Display) {
        eprintln!("[LuminaShot][recording] {:?}: {error}", self.source);
        self.capture = None;
        self.enabled = false;
        self.failed = true;
        self.starting = false;
    }

    fn poll(&mut self, offset: i64) {
        let Some(input) = &self.capture else {
            return;
        };
        loop {
            match input.events.try_recv() {
                Ok(CaptureEvent::Prepared) => self.prepared = true,
                Ok(CaptureEvent::Started) => self.starting = false,
                Ok(CaptureEvent::Samples {
                    recorded_at,
                    frames,
                }) => {
                    let packet = AudioPacket {
                        start: ticks_to_frames(recorded_at + offset),
                        frames,
                    };
                    let cutoff = packet.start - i64::from(SAMPLE_RATE);
                    self.pending.retain(|previous| previous.end() > cutoff);
                    self.pending.push_back(packet);
                }
                Ok(CaptureEvent::Failed(error)) => {
                    self.fail(error);
                    break;
                }
                Err(mpsc::TryRecvError::Disconnected) => {
                    self.fail("Sessão de áudio encerrada");
                    break;
                }
                Err(mpsc::TryRecvError::Empty) => break,
            }
        }
    }

    fn mix_into(&mut self, buffer: &mut [AudioFrame], first_frame: i64) {
        let end = first_frame + buffer.len() as i64;
        let mut consumed = first_frame;
        for packet in &self.pending {
            // Do not add the same source twice if the driver's timestamps overlap.
            let start = packet.start.max(consumed);
            let stop = packet.end().min(end);
            if start >= stop {
                continue;
            }
            let target = &mut buffer[(start - first_frame) as usize..(stop - first_frame) as usize];
            let source =
                &packet.frames[(start - packet.start) as usize..(stop - packet.start) as usize];
            for (output, input) in target.iter_mut().zip(source) {
                output[0] = output[0].saturating_add(input[0]);
                output[1] = output[1].saturating_add(input[1]);
            }
            consumed = stop;
        }
        self.pending.retain(|packet| packet.end() > end);
    }
}

pub(super) struct AudioTimeline {
    microphone: Track,
    system: Track,
    frames_written: i64,
    counter_frequency: i64,
    offset: i64,
}

impl AudioTimeline {
    pub(super) fn new(settings: AudioSettings) -> Result<Self> {
        let mut counter_frequency = 0;
        unsafe {
            QueryPerformanceFrequency(&mut counter_frequency)?;
        }
        Ok(Self {
            microphone: Track::new(AudioSource::Microphone, settings.microphone),
            system: Track::new(AudioSource::System, settings.system_audio),
            frames_written: 0,
            counter_frequency,
            offset: 0,
        })
    }

    pub(super) fn prepare(&mut self) {
        for track in [&mut self.microphone, &mut self.system] {
            track.prepare(self.counter_frequency);
        }
    }

    pub(super) fn preparing(&self) -> bool {
        [&self.microphone, &self.system]
            .iter()
            .any(|track| track.starting && !track.prepared)
    }

    pub(super) fn apply_preferences(&mut self, settings: AudioSettings) {
        for (track, enabled) in [
            (&mut self.microphone, settings.microphone),
            (&mut self.system, settings.system_audio),
        ] {
            track.enabled = enabled;
            if !enabled {
                track.capture = None;
                track.starting = false;
            }
        }
    }

    pub(super) fn resume(&mut self, video_time: i64) -> Result<()> {
        self.poll();
        self.offset = video_time - counter_time(self.counter_frequency)?;
        self.prepare();
        for track in [&mut self.microphone, &mut self.system] {
            track.pending.clear();
            if let Some(input) = &track.capture {
                track.starting = true;
                input.start();
            }
        }
        Ok(())
    }

    pub(super) fn suspend(&mut self) {
        for track in [&mut self.microphone, &mut self.system] {
            if let Some(input) = &track.capture {
                input.pause();
            }
            track.pending.clear();
            track.starting = false;
        }
    }

    pub(super) fn poll(&mut self) {
        self.microphone.poll(self.offset);
        self.system.poll(self.offset);
    }

    pub(super) fn toggle(&mut self, source: AudioSource, paused: bool) {
        let track = match source {
            AudioSource::Microphone => &mut self.microphone,
            AudioSource::System => &mut self.system,
        };
        track.enabled = !track.enabled;
        if track.enabled && !paused {
            track.prepare(self.counter_frequency);
            if let Some(input) = &track.capture {
                input.start();
            }
        } else {
            track.capture = None;
            track.failed = false;
            track.starting = false;
        }
    }

    pub(super) fn settings(&self) -> AudioSettings {
        AudioSettings {
            microphone: self.microphone.enabled,
            system_audio: self.system.enabled,
        }
    }

    pub(super) fn starting(&self) -> AudioSettings {
        AudioSettings {
            microphone: self.microphone.starting,
            system_audio: self.system.starting,
        }
    }

    pub(super) fn warning(&self) -> Option<&'static str> {
        match (self.microphone.failed, self.system.failed) {
            (true, true) => Some("Microfone e som do computador indisponíveis. Confira os dispositivos e as permissões do Windows."),
            (true, false) => Some("Microfone indisponível. Confira o dispositivo e as permissões do Windows."),
            (false, true) => Some("Som do computador indisponível. Confira a saída de áudio do Windows."),
            (false, false) => None,
        }
    }

    pub(super) fn write_until(&mut self, encoder: &Encoder, time: i64) -> Result<()> {
        let target = ticks_to_frames(time);
        let mut buffer = [[0; 2]; 2048];
        while self.frames_written < target {
            let frames = (target - self.frames_written).min(buffer.len() as i64);
            let output = &mut buffer[..frames as usize];
            output.fill([0; 2]);
            self.microphone.mix_into(output, self.frames_written);
            self.system.mix_into(output, self.frames_written);
            encoder.audio(output, self.frames_written)?;
            self.frames_written += frames;
        }
        Ok(())
    }
}

fn counter_time(frequency: i64) -> Result<i64> {
    let mut counter = 0;
    unsafe {
        QueryPerformanceCounter(&mut counter)?;
    }
    Ok((i128::from(counter) * i128::from(TICKS_PER_SECOND) / i128::from(frequency)) as i64)
}

fn ticks_to_frames(ticks: i64) -> i64 {
    (ticks * i64::from(SAMPLE_RATE)).div_euclid(TICKS_PER_SECOND)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixes_timed_mono_voice_and_stereo_output_without_moving_silent_gaps() {
        let mut voice = Track::new(AudioSource::Microphone, true);
        voice.pending.push_back(AudioPacket {
            start: 2,
            frames: decode_pcm(&[100, 0, 200, 0], 1),
        });
        let mut desktop = Track::new(AudioSource::System, true);
        desktop.pending.push_back(AudioPacket {
            start: 3,
            frames: decode_pcm(&[10, 0, 20, 0, 30, 0, 40, 0], 2),
        });
        desktop.pending.push_back(AudioPacket {
            start: 7,
            frames: vec![[60, 70]],
        });

        let mut output = [[0; 2]; 8];
        voice.mix_into(&mut output[..4], 0);
        desktop.mix_into(&mut output[..4], 0);
        voice.mix_into(&mut output[4..], 4);
        desktop.mix_into(&mut output[4..], 4);
        assert_eq!(
            output,
            [
                [0, 0],
                [0, 0],
                [100, 100],
                [210, 220],
                [30, 40],
                [0, 0],
                [0, 0],
                [60, 70]
            ]
        );
    }

    #[test]
    #[ignore = "requires a Windows sound output device"]
    fn opens_default_computer_output_as_a_stereo_loopback() {
        let timeline = AudioTimeline::new(AudioSettings::default()).unwrap();
        let input = Input::prepare(AudioSource::System, timeline.counter_frequency).unwrap();
        let prepared = input.events.recv_timeout(Duration::from_secs(55)).unwrap();
        assert!(matches!(prepared, CaptureEvent::Prepared));
        input.start();
        let started = input.events.recv_timeout(Duration::from_secs(55)).unwrap();
        assert!(matches!(started, CaptureEvent::Started));
        input.pause();
        thread::sleep(Duration::from_millis(150));
        input.start();
        let deadline = std::time::Instant::now() + Duration::from_secs(15);
        loop {
            match input
                .events
                .recv_timeout(deadline.saturating_duration_since(std::time::Instant::now()))
                .unwrap()
            {
                CaptureEvent::Started => break,
                CaptureEvent::Failed(error) => {
                    panic!("Playback endpoint could not resume: {error}")
                }
                _ => {}
            }
        }
    }
}
