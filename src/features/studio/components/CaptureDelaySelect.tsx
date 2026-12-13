import { t } from "../../../i18n";
import { ChevronDown, Timer } from "lucide-react";

interface CaptureDelaySelectProps {
  label: string;
  zeroLabel?: string;
  seconds: number;
  options: readonly number[];
  disabled: boolean;
  onChange: (seconds: number) => void;
}

export function CaptureDelaySelect({ label, zeroLabel = t("Sem atraso"), seconds, options, disabled, onChange }: CaptureDelaySelectProps) {
  return (
    <div className="lumina-capture-delay">
      <Timer size={16} aria-hidden="true" />
      <select
        aria-label={label}
        className="lumina-select"
        value={seconds}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      >
        {options.map((value) => (
          <option key={value} value={value}>{value === 0 ? zeroLabel : `${value} s`}</option>
        ))}
      </select>
      <ChevronDown className="lumina-select-arrow" size={14} aria-hidden="true" />
    </div>
  );
}
