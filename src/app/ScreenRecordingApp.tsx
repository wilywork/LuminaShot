import { nativeMessage } from "../i18n/native";
import { t, locale } from "../i18n";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { LogicalSize, PhysicalPosition, currentMonitor } from "@tauri-apps/api/window";
import { CirclePlay, FolderOpen, Mic, MicOff, Pause, Play, Square, Volume2, VolumeX, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { openPathWithDefaultAppNative, revealPathNative } from "../lib/nativeCapture";
import type { Region } from "../types/luminashot";

type RecordingAction = "pause" | "resume" | "toggleMicrophone" | "toggleSystemAudio" | "finish";
type RecordingPhase = "starting" | "countdown" | "recording" | "paused" | "saving" | "saved" | "cancelled" | "failed";

interface RecordingStatus {
  countdown: number | null;
  elapsedMs: number;
  message: string | null;
  audioPending?: { microphone: boolean; systemAudio: boolean };
  audioWarning: string | null;
  audioControls?: boolean;
  microphone: boolean;
  systemAudio: boolean;
  path: string | null;
  phase: RecordingPhase;
  region?: Region | null;
  sizeBytes: number | null;
}

const phaseLabels = {
  starting: "Preparando gravação",
  countdown: "Iniciando gravação",
  recording: "Gravando tela",
  paused: "Gravação pausada",
  saving: "Salvando vídeo",
  saved: "Vídeo salvo",
  cancelled: "Gravação cancelada",
  failed: "Falha na gravação",
} as const satisfies Record<RecordingPhase, string>;

const BAR_WIDTH = 224;
const BAR_HEIGHT = 36;

function formatElapsed(ms: number) {
  const seconds = Math.floor(ms / 1000);
  const parts = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

function formatFileSize(bytes: number) {
  const unit = bytes < 1_000_000 ? "KB" : "MB";
  return `${(bytes / (unit === "KB" ? 1_000 : 1_000_000)).toLocaleString(locale(), { maximumFractionDigits: 1 })} ${unit}`;
}

export function ScreenRecordingApp() {
  const [status, setStatus] = useState<RecordingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [height, setHeight] = useState(BAR_HEIGHT);
  const surface = useRef<HTMLElement>(null);
  const nativeHeight = useRef(BAR_HEIGHT);
  const phase = status?.phase ?? "starting";
  const preparing = phase === "starting" || phase === "countdown";
  const paused = phase === "paused";
  const running = phase === "recording" || paused;
  const done = phase === "saved" || phase === "failed" || phase === "cancelled";
  const canControl = (preparing || running) && status !== null && !finishing;
  const audioAvailable = status?.audioControls !== false;
  const path = status?.path;
  const message = error ?? status?.message ?? status?.audioWarning;
  const areaX = status?.region?.x;
  const areaY = status?.region?.y;
  const areaRight = areaX != null && status?.region ? areaX + status.region.width : undefined;

  useLayoutEffect(() => {
    const panel = surface.current;
    if (!panel) return;
    document.documentElement.classList.add("screen-recording-open");
    const observer = new window.ResizeObserver(() => {
      setHeight(Math.max(BAR_HEIGHT, Math.ceil(panel.getBoundingClientRect().height)));
    });
    observer.observe(panel);
    return () => {
      observer.disconnect();
      document.documentElement.classList.remove("screen-recording-open");
    };
  }, []);

  useEffect(() => {
    const panel = getCurrentWebviewWindow();
    let active = true;
    async function resize() {
      if (height === nativeHeight.current) return;
      const geometry = await Promise.all([currentMonitor(), panel.outerPosition()]).catch(() => null);
      if (!active) return;
      const [monitor, position] = geometry ?? [];
      if (monitor && position) {
        const { workArea, scaleFactor } = monitor;
        const previousBottom = position.y + Math.round(nativeHeight.current * scaleFactor);
        const nextHeight = Math.ceil(height * scaleFactor);
        const aboveRegion = areaX != null && areaY != null && areaRight != null
          && position.x < areaRight && position.x + BAR_WIDTH * scaleFactor > areaX
          && previousBottom <= areaY;
        const y = aboveRegion ? previousBottom - nextHeight : position.y;
        const bottom = workArea.position.y + workArea.size.height - nextHeight;
        const clampedY = Math.max(workArea.position.y, Math.min(y, bottom));
        if (position.y !== clampedY) await panel.setPosition(new PhysicalPosition(position.x, clampedY));
      }
      if (!active) return;
      await panel.setSize(new LogicalSize(BAR_WIDTH, height));
      nativeHeight.current = height;
    }
    void resize().catch(() => undefined);
    return () => { active = false; };
  }, [areaRight, areaX, areaY, height]);

  useEffect(() => {
    if (phase === "cancelled") void getCurrentWebviewWindow().close().catch((reason) => setError(String(reason)));
  }, [phase]);

  useEffect(() => {
    let active = true;
    let timer: number;

    async function refresh() {
      try {
        const next = await invoke<RecordingStatus | null>("screen_recording_status");
        if (!active) return;
        setStatus(next);
        if (next?.phase === "saved" || next?.phase === "failed" || next?.phase === "cancelled") return;
      } catch (reason) {
        if (!active) return;
        setError(String(reason));
      }
      timer = window.setTimeout(refresh, 160);
    }

    void refresh();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  async function perform(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(String(reason));
      setFinishing(false);
    }
  }

  function control(action: RecordingAction) {
    if (action === "finish") setFinishing(true);
    void perform(() => invoke("control_screen_recording", { action }));
  }

  const microphoneButton = (
    <button
      type="button"
      aria-label={t("Microfone")}
      aria-busy={status?.audioPending?.microphone || undefined}
      aria-pressed={Boolean(status?.microphone)}
      disabled={!canControl || !audioAvailable}
      title={!audioAvailable ? t("Microfone indisponível") : status?.audioPending?.microphone ? t("Conectando microfone. Clique para silenciar") : status?.microphone ? t("Silenciar microfone") : t("Ligar microfone")}
      onClick={() => control("toggleMicrophone")}
    >
      {status?.microphone ? <Mic size={17} aria-hidden="true" /> : <MicOff size={17} aria-hidden="true" />}
    </button>
  );

  const systemAudioButton = (
    <button
      type="button"
      aria-label={t("Som do computador")}
      aria-busy={status?.audioPending?.systemAudio || undefined}
      aria-pressed={Boolean(status?.systemAudio)}
      disabled={!canControl || !audioAvailable}
      title={!audioAvailable ? t("Som do computador indisponível") : status?.audioPending?.systemAudio ? t("Conectando o som do computador. Clique para silenciar") : status?.systemAudio ? t("Silenciar som do computador") : t("Ligar som do computador")}
      onClick={() => control("toggleSystemAudio")}
    >
      {status?.systemAudio ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}
    </button>
  );

  const pauseLabel = paused ? t("Retomar gravação") : t("Pausar gravação");

  return (
    <main ref={surface} className="recording-panel" aria-label={t("Controles da gravação de tela")} onKeyDown={(event) => {
      if (event.key === "Escape" && preparing && status && !finishing) control("finish");
    }}>
      <div className="recording-panel__bar" data-tauri-drag-region>
        {running ? (
          <>
            <div className="recording-panel__clock" aria-label={t(phaseLabels[phase])} title={t("Mover controles")} data-tauri-drag-region>
              <span className={`recording-panel__dot recording-panel__dot--${phase}`} aria-hidden="true" data-tauri-drag-region />
              <time aria-label={t("Tempo gravado")} data-tauri-drag-region>{formatElapsed(status?.elapsedMs ?? 0)}</time>
            </div>
            {microphoneButton}
            {systemAudioButton}
            <button type="button" aria-label={pauseLabel} title={pauseLabel} disabled={!canControl} onClick={() => control(paused ? "resume" : "pause")}>
              {paused ? <Play size={17} fill="currentColor" aria-hidden="true" /> : <Pause size={17} fill="currentColor" aria-hidden="true" />}
            </button>
            <button className="recording-panel__stop" type="button" aria-label={t("Finalizar gravação")} title={t("Finalizar gravação")} disabled={!canControl} onClick={() => control("finish")}>
              <Square size={15} fill="currentColor" aria-hidden="true" />
            </button>
          </>
        ) : (
          <>
            <strong className="recording-panel__phase" role="status" data-tauri-drag-region>
              {phase === "countdown" ? t("Começa em {0}", status?.countdown ?? 3) : phase === "starting" && (status?.audioPending?.microphone || status?.audioPending?.systemAudio) ? t("Preparando áudio") : t(phaseLabels[phase])}
            </strong>
            {preparing ? <>{microphoneButton}{systemAudioButton}</> : null}
            {preparing || done ? (
              <button type="button" aria-label={done ? t("Fechar painel") : t("Cancelar gravação")} title={done ? t("Fechar painel") : t("Cancelar gravação")} disabled={preparing && (!status || finishing)} onClick={() => {
                if (done) void perform(() => getCurrentWebviewWindow().close());
                else control("finish");
              }}>
                <X size={17} aria-hidden="true" />
              </button>
            ) : null}
          </>
        )}
      </div>

      {path ? (
        <div className="recording-panel__result">
          <div className="recording-panel__file" title={path}>
            <span>{path.split(/[\\/]/).pop()}</span>
            {status?.sizeBytes != null ? <small>{formatFileSize(status.sizeBytes)}</small> : null}
          </div>
          <div className="recording-panel__controls">
            <button type="button" onClick={() => void perform(() => openPathWithDefaultAppNative(path))}>
              <CirclePlay size={16} aria-hidden="true" /> {t("Abrir vídeo")}
            </button>
            <button type="button" onClick={() => void perform(() => revealPathNative(path))}>
              <FolderOpen size={16} aria-hidden="true" /> {t("Mostrar na pasta")}
            </button>
          </div>
        </div>
      ) : null}

      {message ? <p className="recording-panel__message" role="status">{nativeMessage(message)}</p> : null}
    </main>
  );
}
