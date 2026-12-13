import { t } from "../../../i18n";
import { ChevronDown, Clipboard, ClipboardList, History, Mic, MicOff, Pause, Play, Scan, Settings, Video, Volume2, VolumeX } from "lucide-react";
import { useRef, useState } from "react";
import type { ClipboardHistoryConfig, RecordingAudioOptions, RecordingQuality } from "../../../types/luminashot";
import { normalizeRecordingFps, normalizeRecordingQuality, RECORDING_COUNTDOWN_OPTIONS, RECORDING_FPS_OPTIONS, RECORDING_QUALITY_OPTIONS } from "../../../lib/recordingPreferences";
import { CaptureDelaySelect } from "./CaptureDelaySelect";

interface HomeRecordingCardProps {
  audio: RecordingAudioOptions;
  quality: RecordingQuality;
  fps: number;
  countdownSeconds: number;
  onCountdownChange: (seconds: number) => void;
  onFpsChange: (fps: number) => void;
  onQualityChange: (quality: RecordingQuality) => void;
  available: boolean;
  busy: boolean;
  opening: boolean;
  onAudioChange: (audio: RecordingAudioOptions) => void;
  onSelectRegion: () => void;
}

export function HomeRecordingCard({
  audio, quality, fps, countdownSeconds, onCountdownChange, onFpsChange, onQualityChange,
  available, busy, opening, onAudioChange, onSelectRegion,
}: HomeRecordingCardProps) {
  return (
    <section className="lumina-card lumina-home-control-card lumina-home-recording" aria-labelledby="home-recording-title">
      <h2 id="home-recording-title" className="lumina-section-title lumina-home-section-title">
        <Video size={18} aria-hidden="true" />
        {t("Gravação")}
      </h2>
      {available ? (
        <>
          <div className="lumina-home-recording-options">
            <fieldset className="lumina-home-recording-group" disabled={busy}>
              <legend>{t("Áudio")}</legend>
              <label className="lumina-home-switch">
                {audio.microphone ? <Mic size={17} aria-hidden="true" /> : <MicOff size={17} aria-hidden="true" />}
                <span>{t("Microfone")}</span>
                <input
                  type="checkbox"
                  role="switch"
                  className="lumina-home-switch-input"
                  checked={audio.microphone}
                  onChange={(event) => onAudioChange({ ...audio, microphone: event.currentTarget.checked })}
                />
              </label>
              <label className="lumina-home-switch">
                {audio.systemAudio ? <Volume2 size={17} aria-hidden="true" /> : <VolumeX size={17} aria-hidden="true" />}
                <span>{t("Som do computador")}</span>
                <input
                  type="checkbox"
                  role="switch"
                  className="lumina-home-switch-input"
                  checked={audio.systemAudio}
                  onChange={(event) => onAudioChange({ ...audio, systemAudio: event.currentTarget.checked })}
                />
              </label>
            </fieldset>
            <fieldset className="lumina-home-recording-group" disabled={busy}>
              <legend>{t("Vídeo")}</legend>
              <label className="lumina-home-recording-field">
                {t("Qualidade")}
                <span className="lumina-select-wrap">
                  <select className="lumina-select" value={quality} onChange={(event) => onQualityChange(normalizeRecordingQuality(event.currentTarget.value))}>
                    {RECORDING_QUALITY_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{t(label)}</option>)}
                  </select>
                  <ChevronDown className="lumina-select-arrow" size={15} aria-hidden="true" />
                </span>
              </label>
              <label className="lumina-home-recording-field">
                FPS
                <span className="lumina-select-wrap">
                  <select className="lumina-select" value={fps} onChange={(event) => onFpsChange(normalizeRecordingFps(Number(event.currentTarget.value)))}>
                    {RECORDING_FPS_OPTIONS.map((value) => <option key={value} value={value}>{value} fps</option>)}
                  </select>
                  <ChevronDown className="lumina-select-arrow" size={15} aria-hidden="true" />
                </span>
              </label>
            </fieldset>
          </div>
          <div className="lumina-home-recording-footer">
            <CaptureDelaySelect
              label={t("Contagem regressiva da gravação")}
              zeroLabel={t("Sem contagem regressiva")}
              seconds={countdownSeconds}
              options={RECORDING_COUNTDOWN_OPTIONS}
              disabled={busy}
              onChange={onCountdownChange}
            />
            <button type="button" className="lumina-capture-btn lumina-home-recording-action" disabled={busy} onClick={onSelectRegion}>
              {opening ? <span className="lumina-spinner" aria-hidden="true" /> : <Scan size={18} aria-hidden="true" />}
              {opening ? t("Abrindo seleção…") : t("Selecionar área para gravar")}
            </button>
          </div>
        </>
      ) : <p className="lumina-home-control-detail">{t("Disponível no aplicativo para Windows e Linux.")}</p>}
    </section>
  );
}

interface HomeClipboardCardProps {
  config: ClipboardHistoryConfig;
  onUpdateConfig: (config: ClipboardHistoryConfig) => Promise<void> | void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
}

export function HomeClipboardCard({ config, onUpdateConfig, onOpenHistory, onOpenSettings }: HomeClipboardCardProps) {
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  async function update(change: Partial<ClipboardHistoryConfig>) {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await onUpdateConfig({ ...config, ...change });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <section className="lumina-card lumina-home-control-card" aria-labelledby="home-clipboard-title">
      <div className="lumina-capture-header">
        <h2 id="home-clipboard-title" className="lumina-section-title lumina-home-section-title">
          <Clipboard size={18} aria-hidden="true" />
          {t("Área de transferência")}
        </h2>
        <button type="button" className="lumina-import-btn" onClick={onOpenSettings} aria-label={t("Configurações da área de transferência")}>
          <Settings size={16} aria-hidden="true" />
          {t("Configurações")}
        </button>
      </div>
      <div className="lumina-home-control-row">
        <div className="lumina-home-control-options" role="group" aria-label={t("Histórico da área de transferência")}>
          <label className="lumina-home-switch">
            <History size={17} aria-hidden="true" />
            <span>{t("Registrar histórico")}</span>
            <input
              type="checkbox"
              role="switch"
              className="lumina-home-switch-input"
              checked={config.enabled}
              disabled={saving}
              onChange={(event) => void update({ enabled: event.currentTarget.checked, paused: false })}
            />
          </label>
        </div>
        <div className="lumina-home-control-options">
          <button
            type="button"
            className="lumina-btn-secondary lumina-home-control-action"
            disabled={!config.enabled || saving}
            onClick={() => void update({ paused: !config.paused })}
            aria-label={config.paused ? t("Retomar histórico da área de transferência") : t("Pausar histórico da área de transferência")}
          >
            {config.paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
            {config.paused ? t("Retomar") : t("Pausar")}
          </button>
          <button type="button" className="lumina-btn-secondary lumina-home-control-action" disabled={!config.enabled} onClick={onOpenHistory}>
            <ClipboardList size={17} aria-hidden="true" />
            {t("Abrir histórico")}
          </button>
        </div>
      </div>
    </section>
  );
}
