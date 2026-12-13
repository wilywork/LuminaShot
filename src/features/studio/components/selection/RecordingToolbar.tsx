import { t } from "../../../../i18n";
import { useState, type CSSProperties, type RefObject } from "react";
import type { RecordingAudioOptions, Region } from "../../../../types/luminashot";
import { DEFAULT_RECORDING_AUDIO } from "../../../../lib/recordingPreferences";
import { OverlayToolbarButton } from "../OverlayToolbarButton";
import { useVerticalToolbarClamp } from "./useToolbarClamp";

export const RECORDING_TOOLBAR_WIDTH = 48;

interface RecordingToolbarProps {
  onStart: (options: RecordingAudioOptions) => void;
  autoFocus?: boolean;
  initialAudio?: RecordingAudioOptions;
  selection: Region;
  actionsRef: RefObject<HTMLDivElement | null>;
  starting: boolean;
  style: CSSProperties;
}

export function RecordingToolbar({ actionsRef, autoFocus, initialAudio = DEFAULT_RECORDING_AUDIO, onStart, selection, starting, style }: RecordingToolbarProps) {
  const [microphone, setMicrophone] = useState(initialAudio.microphone);
  const [systemAudio, setSystemAudio] = useState(initialAudio.systemAudio);
  const railRef = useVerticalToolbarClamp<HTMLDivElement>(JSON.stringify(style), actionsRef);
  const small = Math.min(selection.width, selection.height) < 64;

  return (
    <div
      aria-label={t("Gravação de tela")}
      className="flameshot-toolbar flameshot-toolbar--tools flameshot-toolbar--recording"
      onDoubleClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      ref={railRef}
      role="group"
      style={{ ...style, width: RECORDING_TOOLBAR_WIDTH }}
    >
      <OverlayToolbarButton
        autoFocus={autoFocus}
        compact
        disabled={starting}
        icon="record"
        onClick={() => onStart({ microphone, systemAudio })}
        title={starting ? t("Preparando gravação…") : small ? t("Gravar tela (área mínima de 64 × 64)") : t("Gravar área selecionada")}
        tone="danger"
      />
      <OverlayToolbarButton
        active={microphone}
        compact
        disabled={starting}
        icon={microphone ? "mic" : "mic-off"}
        onClick={() => setMicrophone(!microphone)}
        pressed={microphone}
        title={microphone ? t("Microfone ligado. Clique para desligar") : t("Microfone desligado. Clique para ligar")}
      />
      <OverlayToolbarButton
        active={systemAudio}
        compact
        disabled={starting}
        icon={systemAudio ? "speaker" : "speaker-off"}
        onClick={() => setSystemAudio((enabled) => !enabled)}
        pressed={systemAudio}
        title={systemAudio ? t("Som do computador ligado. Clique para desligar") : t("Som do computador desligado. Clique para ligar")}
      />
    </div>
  );
}
