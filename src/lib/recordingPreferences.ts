import type { RecordingAudioOptions, RecordingQuality } from "../types/luminashot";

export const DEFAULT_RECORDING_COUNTDOWN_SECONDS = 3;
export const RECORDING_COUNTDOWN_OPTIONS = Array.from({ length: 11 }, (_, seconds) => seconds);

export function normalizeRecordingCountdownSeconds(value: unknown): number {
  return typeof value === "number" && RECORDING_COUNTDOWN_OPTIONS.includes(value)
    ? value
    : DEFAULT_RECORDING_COUNTDOWN_SECONDS;
}

export const DEFAULT_RECORDING_FPS = 30;
export const RECORDING_FPS_OPTIONS = [25, 30, 35, 40, 45, 50, 55, 60];

export function normalizeRecordingFps(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 24 || value > 60) {
    return DEFAULT_RECORDING_FPS;
  }

  return Math.round(value / 5) * 5;
}

export const RECORDING_QUALITY_OPTIONS = [
  { value: "compact", label: "Compacta · até 1080p" },
  { value: "balanced", label: "Equilibrada · até 1440p" },
  { value: "high", label: "Alta · até 4K" },
] as const;

export function normalizeRecordingQuality(value: unknown): RecordingQuality {
  return value === "compact" || value === "high" ? value : "balanced";
}

export const DEFAULT_RECORDING_AUDIO: RecordingAudioOptions = {
  microphone: false,
  systemAudio: false,
};
