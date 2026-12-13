import { t } from "../../../../i18n";
interface SelectionHintProps {
  x: number;
  y: number;
  visible: boolean;
  recordingAvailable: boolean;
  recordingIntent: boolean;
}

export function SelectionHint({ x, y, visible, recordingAvailable, recordingIntent }: SelectionHintProps) {
  if (!visible) {
    return null;
  }

  const flipX = typeof window !== "undefined" && x > window.innerWidth - (recordingAvailable ? 265 : 180);
  const flipY = typeof window !== "undefined" && y > window.innerHeight - 60;

  const transform = `${flipX ? "translateX(calc(-100% - 14px))" : "translateX(14px)"} ${
    flipY ? "translateY(calc(-100% - 14px))" : "translateY(18px)"
  }`;

  return (
    <div
      aria-hidden
      className="flameshot-hint"
      style={{
        left: `${x}px`,
        top: `${y}px`,
        transform,
      }}
    >
      {recordingIntent ? t("Selecione a área que deseja gravar") : recordingAvailable ? t("Selecione uma área para capturar ou gravar") : t("Selecione uma área")}
    </div>
  );
}
