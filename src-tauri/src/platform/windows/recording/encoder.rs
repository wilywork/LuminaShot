use std::{os::windows::ffi::OsStrExt, path::Path, ptr, slice};

use windows::{
    core::{Result, GUID, PCWSTR},
    Win32::Media::MediaFoundation::*,
};

pub(super) const SAMPLE_RATE: u32 = 48_000;
pub(super) const AUDIO_CHANNELS: u32 = 2;
pub(super) const AUDIO_FRAME_BYTES: u32 = 4;
pub(super) type AudioFrame = [i16; AUDIO_CHANNELS as usize];
pub(super) const TICKS_PER_SECOND: i64 = 10_000_000;

#[derive(Clone, Copy, Default, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum VideoQuality {
    Compact,
    #[default]
    Balanced,
    High,
}

impl VideoQuality {
    pub(super) fn resolution_limit(self) -> (f64, f64) {
        match self {
            Self::Compact => (1920.0, 1080.0),
            Self::Balanced => (2560.0, 1440.0),
            Self::High => (3840.0, 2160.0),
        }
    }
}

pub(super) struct Encoder {
    writer: IMFSinkWriter,
    video: u32,
    audio: u32,
}

impl Encoder {
    pub(super) fn new(
        path: &Path,
        width: u32,
        height: u32,
        profile: VideoQuality,
        fps: u32,
    ) -> Result<Self> {
        let path: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
        let pixels = width * height;
        let (bitrate, max_bitrate, quality_level) = match profile {
            VideoQuality::Compact => (pixels, 3_000_000, 64),
            VideoQuality::Balanced => (pixels * 3 / 2, 6_000_000, 71),
            VideoQuality::High => (pixels * 2, 14_000_000, 77),
        };
        let bitrate = (u64::from(bitrate) * u64::from(fps) / 30).clamp(240_000, max_bitrate) as u32;

        unsafe {
            let writer = MFCreateSinkWriterFromURL(PCWSTR(path.as_ptr()), None, None)?;
            let video_output = video_type(&MFVideoFormat_H264, width, height, fps)?;
            video_output.SetUINT32(&MF_MT_AVG_BITRATE, bitrate)?;
            video_output.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
            let video = writer.AddStream(&video_output)?;

            let video_input = video_type(&MFVideoFormat_RGB32, width, height, fps)?;
            video_input.SetUINT32(&MF_MT_DEFAULT_STRIDE, width * 4)?;
            let quality = quality_settings(quality_level)?;
            if writer
                .SetInputMediaType(video, &video_input, &quality)
                .is_err()
            {
                writer.SetInputMediaType(video, &video_input, None)?;
            }

            let audio_output = audio_type(&MFAudioFormat_AAC)?;
            audio_output.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 16_000)?;
            audio_output.SetUINT32(&MF_MT_AAC_PAYLOAD_TYPE, 0)?;
            let audio = writer.AddStream(&audio_output)?;
            let audio_input = audio_type(&MFAudioFormat_PCM)?;
            audio_input.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, AUDIO_FRAME_BYTES)?;
            audio_input.SetUINT32(
                &MF_MT_AUDIO_AVG_BYTES_PER_SECOND,
                SAMPLE_RATE * AUDIO_FRAME_BYTES,
            )?;
            writer.SetInputMediaType(audio, &audio_input, None)?;
            writer.BeginWriting()?;
            Ok(Self {
                writer,
                video,
                audio,
            })
        }
    }

    pub(super) fn video(&self, bytes: &[u8], time: i64, duration: i64) -> Result<()> {
        self.write(self.video, bytes, time, duration)
    }

    pub(super) fn audio(&self, frames: &[AudioFrame], first_frame: i64) -> Result<()> {
        // Media Foundation PCM is little-endian and Windows uses that byte order.
        let bytes = unsafe {
            slice::from_raw_parts(frames.as_ptr().cast::<u8>(), std::mem::size_of_val(frames))
        };
        let time = frames_to_ticks(first_frame);
        self.write(
            self.audio,
            bytes,
            time,
            frames_to_ticks(first_frame + frames.len() as i64) - time,
        )
    }

    fn write(&self, stream: u32, bytes: &[u8], time: i64, duration: i64) -> Result<()> {
        unsafe {
            let buffer = MFCreateMemoryBuffer(bytes.len() as u32)?;
            let mut data = ptr::null_mut();
            buffer.Lock(&mut data, None, None)?;
            slice::from_raw_parts_mut(data, bytes.len()).copy_from_slice(bytes);
            buffer.Unlock()?;
            buffer.SetCurrentLength(bytes.len() as u32)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(time)?;
            sample.SetSampleDuration(duration)?;
            self.writer.WriteSample(stream, &sample)
        }
    }

    pub(super) fn finish(self) -> Result<()> {
        unsafe { self.writer.Finalize() }
    }
}

pub(super) fn frames_to_ticks(frames: i64) -> i64 {
    frames * TICKS_PER_SECOND / i64::from(SAMPLE_RATE)
}

fn video_type(format: &GUID, width: u32, height: u32, fps: u32) -> Result<IMFMediaType> {
    unsafe {
        let media_type = MFCreateMediaType()?;
        media_type.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        media_type.SetGUID(&MF_MT_SUBTYPE, format)?;
        media_type.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        media_type.SetUINT64(
            &MF_MT_FRAME_SIZE,
            (u64::from(width) << 32) | u64::from(height),
        )?;
        media_type.SetUINT64(&MF_MT_FRAME_RATE, (u64::from(fps) << 32) | 1)?;
        media_type.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, (1 << 32) | 1)?;
        Ok(media_type)
    }
}

fn audio_type(format: &GUID) -> Result<IMFMediaType> {
    unsafe {
        let media_type = MFCreateMediaType()?;
        media_type.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        media_type.SetGUID(&MF_MT_SUBTYPE, format)?;
        media_type.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, AUDIO_CHANNELS)?;
        media_type.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, SAMPLE_RATE)?;
        media_type.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        Ok(media_type)
    }
}

fn quality_settings(quality: u32) -> Result<IMFAttributes> {
    unsafe {
        let mut settings = None;
        MFCreateAttributes(&mut settings, 3)?;
        let settings = settings.expect("MFCreateAttributes succeeded");
        settings.SetUINT32(
            &CODECAPI_AVEncCommonRateControlMode,
            eAVEncCommonRateControlMode_Quality.0 as u32,
        )?;
        settings.SetUINT32(&CODECAPI_AVEncCommonQuality, quality)?;
        settings.SetUINT32(&CODECAPI_AVEncMPVDefaultBPictureCount, 2)?;
        Ok(settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

    #[test]
    fn finalizes_a_playable_mp4_with_video_and_stereo_audio() {
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
            let _com = scopeguard::guard((), |()| CoUninitialize());
            MFStartup(MF_VERSION, MFSTARTUP_FULL).unwrap();
            let _mf = scopeguard::guard((), |()| {
                let _ = MFShutdown();
            });

            let directory = tempfile::tempdir().unwrap();
            let pending = tempfile::Builder::new()
                .suffix(".mp4")
                .tempfile_in(directory.path())
                .unwrap()
                .into_temp_path();
            let (width, height) = (792, 422);
            let fps = 60;
            let encoder =
                Encoder::new(&pending, width, height, VideoQuality::Balanced, fps).unwrap();
            let mut frame = vec![0; (width * height * 4) as usize];
            // A red upper half and a blue lower half make upside-down RGB
            // input, or a swap of red and blue, visible on decode.
            for (index, pixel) in frame.chunks_exact_mut(4).enumerate() {
                pixel[if index < (width * height / 2) as usize {
                    2
                } else {
                    0
                }] = 255;
            }
            let sample_fps = i64::from(fps);
            let samples_per_frame = SAMPLE_RATE as i64 / sample_fps;
            let silence = vec![[0; 2]; samples_per_frame as usize];
            for i in 0..sample_fps {
                let time = i * TICKS_PER_SECOND / sample_fps;
                let end = (i + 1) * TICKS_PER_SECOND / sample_fps;
                encoder.video(&frame, time, end - time).unwrap();
                encoder.audio(&silence, i * samples_per_frame).unwrap();
            }
            encoder.finish().unwrap();
            let (path, size) = super::super::save_recording(pending, directory.path()).unwrap();
            assert!(
                size > 0 && size < 100_000,
                "Unexpected size for one second of static video: {size}"
            );

            let path: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
            let reader = MFCreateSourceReaderFromURL(PCWSTR(path.as_ptr()), None).unwrap();
            let video_stream = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
            let audio_stream = MF_SOURCE_READER_FIRST_AUDIO_STREAM.0 as u32;
            let video = reader.GetNativeMediaType(video_stream, 0).unwrap();
            let audio = reader.GetNativeMediaType(audio_stream, 0).unwrap();
            assert_eq!(video.GetGUID(&MF_MT_SUBTYPE).unwrap(), MFVideoFormat_H264);
            assert_eq!(
                video.GetUINT64(&MF_MT_FRAME_SIZE).unwrap(),
                (u64::from(width) << 32) | u64::from(height)
            );
            assert_eq!(audio.GetGUID(&MF_MT_SUBTYPE).unwrap(), MFAudioFormat_AAC);
            assert_eq!(audio.GetUINT32(&MF_MT_AUDIO_NUM_CHANNELS).unwrap(), 2);

            assert_eq!(
                video.GetUINT64(&MF_MT_FRAME_RATE).unwrap(),
                (u64::from(fps) << 32) | 1
            );
            let decoded_type = video_type(&MFVideoFormat_NV12, width, height, fps).unwrap();
            reader
                .SetCurrentMediaType(video_stream, None, &decoded_type)
                .unwrap();
            let mut sample = None;
            let mut flags = 0;
            reader
                .ReadSample(
                    video_stream,
                    0,
                    None,
                    Some(&mut flags),
                    None,
                    Some(&mut sample),
                )
                .unwrap();
            let frame = sample.unwrap().ConvertToContiguousBuffer().unwrap();
            let mut data = ptr::null_mut();
            let mut length = 0;
            frame.Lock(&mut data, None, Some(&mut length)).unwrap();
            let bytes = slice::from_raw_parts(data, length as usize);
            let stride = reader
                .GetCurrentMediaType(video_stream)
                .unwrap()
                .GetUINT32(&MF_MT_DEFAULT_STRIDE)
                .unwrap_or(width) as usize;
            let upper = bytes[16 * stride + 32];
            let lower = bytes[(height as usize - 16) * stride + 32];
            frame.Unlock().unwrap();
            assert!(
                upper > lower + 10,
                "Red should be above blue: upper {upper}, lower {lower}"
            );
        }
    }
}
