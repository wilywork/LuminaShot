import { t } from "../../../i18n";
import {
  AppWindow,
  Camera,
  ChevronDown,
  ImageUp,
  Maximize,
  Monitor,
  SquareDashed,
} from "lucide-react";
import type { NativeMonitorInfo } from "../../../types/luminashot";
import { CaptureDelaySelect } from "./CaptureDelaySelect";

const captureModes = [
  { id: "region", label: "Região", Icon: SquareDashed },
  { id: "fullscreen", label: "Tela inteira", Icon: Maximize },
  { id: "window", label: "Janela ativa", Icon: AppWindow },
  { id: "monitor", label: "Monitor", Icon: Monitor },
] as const;

const captureDelayOptions = Array.from({ length: 11 }, (_, seconds) => seconds);

export type CaptureModeType = (typeof captureModes)[number]["id"];

interface CaptureModeCardsProps {
  activeMode: CaptureModeType;
  onSelectMode: (mode: CaptureModeType) => void;
  onExecuteCapture: () => void;
  onRequestImport: () => void;
  isCapturing: boolean;
  showCaptureProgress?: boolean;
  monitors: NativeMonitorInfo[];
  selectedMonitorId: number | null;
  onSelectedMonitorChange: (monitorId: number) => void;
  captureDelaySeconds: number;
  onCaptureDelayChange: (seconds: number) => void;
}

export function CaptureModeCards({
  activeMode,
  onSelectMode,
  onExecuteCapture,
  onRequestImport,
  isCapturing,
  showCaptureProgress = true,
  monitors,
  selectedMonitorId,
  onSelectedMonitorChange,
  captureDelaySeconds,
  onCaptureDelayChange,
}: CaptureModeCardsProps) {
  const monitorAvailable = selectedMonitorId !== null;

  return (
    <section className="lumina-capture-section lumina-card" aria-labelledby="capture-title">
      <div className="lumina-capture-header">
        <h2 id="capture-title" className="lumina-section-title lumina-home-section-title">
          <Camera size={18} aria-hidden="true" />
          {t("Captura")}
        </h2>
        <button
          type="button"
          className="lumina-import-btn"
          onClick={onRequestImport}
          disabled={isCapturing}
        >
          <ImageUp size={16} aria-hidden="true" />
          {t("Importar imagem")}
        </button>
      </div>

      <div className="lumina-mode-grid" role="group" aria-label={t("Modo de captura")}>
        {captureModes.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            className="lumina-mode-card"
            aria-pressed={activeMode === id}
            onClick={() => onSelectMode(id)}
            disabled={isCapturing || (id === "monitor" && !monitorAvailable)}
          >
            <Icon size={20} aria-hidden="true" />
            <span>{t(label)}</span>
          </button>
        ))}
      </div>

      {activeMode === "monitor" && monitors.length > 1 && (
        <label className="lumina-monitor-field">
          <span>Monitor</span>
          <span className="lumina-select-wrap">
            <select
              className="lumina-select"
              value={selectedMonitorId ?? ""}
              disabled={isCapturing}
              onChange={(event) => onSelectedMonitorChange(Number(event.target.value))}
            >
              {monitors.map((monitor, index) => (
                <option key={monitor.id} value={monitor.id}>
                  {index + 1} · {monitor.friendlyName || "Monitor"} ({monitor.width} × {monitor.height})
                </option>
              ))}
            </select>
            <ChevronDown className="lumina-select-arrow" size={14} aria-hidden="true" />
          </span>
        </label>
      )}

      <div className="lumina-capture-actions">
        <CaptureDelaySelect
          label={t("Temporizador de captura")}
          seconds={captureDelaySeconds}
          options={captureDelayOptions}
          disabled={isCapturing}
          onChange={onCaptureDelayChange}
        />

        <button
          type="button"
          className="lumina-capture-btn"
          onClick={onExecuteCapture}
          disabled={isCapturing || (activeMode === "monitor" && !monitorAvailable)}
        >
          {isCapturing && showCaptureProgress ? (
            <>
              <span className="lumina-spinner" aria-hidden="true" />
              {t("Capturando…")}
            </>
          ) : (
            <>
              <Camera size={18} aria-hidden="true" />
              {t("Capturar")}
            </>
          )}
        </button>
      </div>
    </section>
  );
}
