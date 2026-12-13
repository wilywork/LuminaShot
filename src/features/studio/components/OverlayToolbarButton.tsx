import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type OverlayToolbarIconName =
  | "area"
  | "arrow"
  | "back"
  | "blur"
  | "circle"
  | "clear"
  | "close"
  | "copy"
  | "folder"
  | "fullscreen"
  | "highlight"
  | "home"
  | "line"
  | "mic"
  | "mic-off"
  | "minus"
  | "number"
  | "open"
  | "path"
  | "pencil"
  | "pixelate"
  | "plus"
  | "print"
  | "record"
  | "redo"
  | "rectangle"
  | "save"
  | "solid"
  | "speaker"
  | "speaker-off"
  | "text"
  | "undo";

interface OverlayToolbarButtonProps {
  active?: boolean;
  autoFocus?: boolean;
  compact?: boolean;
  disabled?: boolean;
  icon: OverlayToolbarIconName;
  label?: string;
  onClick: () => void;
  pressed?: boolean;
  title: string;
  tone?: "accent" | "ghost" | "primary" | "danger";
}

export function OverlayToolbarIcon({ name }: { name: OverlayToolbarIconName }) {
  switch (name) {
    case "record":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="6" />
          <circle cx="8" cy="8" r="2.7" fill="currentColor" stroke="none" />
        </svg>
      );
    case "mic":
    case "mic-off":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <rect x="6" y="2" width="4" height="8" rx="2" />
          <path d="M3.5 7.5v.3a4.5 4.5 0 0 0 9 0v-.3M8 12.3v2" />
          {name === "mic-off" ? <path d="m2 2 12 12" /> : null}
        </svg>
      );
    case "speaker":
    case "speaker-off":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M2 6h3l3.5-3v10L5 10H2z" />
          {name === "speaker" ? <path d="M10.7 5.8a3 3 0 0 1 0 4.4m1.6-6a5.3 5.3 0 0 1 0 7.6" /> : <path d="m10.5 6 4 4m0-4-4 4" />}
        </svg>
      );
    case "back":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M10 13 5 8l5-5" />
        </svg>
      );
    case "home":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M2.5 7.5 8 2.5l5.5 5V13a1 1 0 0 1-1 1h-3.5v-3.5h-2V14H3.5a1 1 0 0 1-1-1z" />
        </svg>
      );
    case "close":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M4 4 12 12" />
          <path d="M12 4 4 12" />
        </svg>
      );
    case "copy":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <rect height="8" rx="1.5" width="7" x="6" y="4" />
          <path d="M4 10H3a1 1 0 0 1-1-1V3.5A1.5 1.5 0 0 1 3.5 2H9a1 1 0 0 1 1 1v1" />
        </svg>
      );
    case "save":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M3 2.5h8l2 2V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z" />
          <path d="M5 2.5v4h5v-4" />
          <path d="M5 11h6" />
        </svg>
      );
    case "folder":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M2 5.5h4l1.2-1.5H14v7.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />
        </svg>
      );
    case "path":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M6.2 10.2 4.5 12a2.1 2.1 0 1 1-3-3L3.3 7.2" />
          <path d="M9.8 5.8 11.5 4a2.1 2.1 0 1 1 3 3l-1.8 1.8" />
          <path d="M5.5 10.5 10.5 5.5" />
        </svg>
      );
    case "fullscreen":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M2.5 6V2.5H6" />
          <path d="M10 2.5h3.5V6" />
          <path d="M13.5 10v3.5H10" />
          <path d="M6 13.5H2.5V10" />
        </svg>
      );
    case "rectangle":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <rect height="9" rx="1.5" width="11" x="2.5" y="3.5" />
        </svg>
      );
    case "arrow":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M3 12 12 3" />
          <path d="M7.5 3H12v4.5" />
        </svg>
      );
    case "text":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M3 3.5h10" />
          <path d="M8 3.5v9" />
          <path d="M5.5 12.5h5" />
        </svg>
      );
    case "undo":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M6 5H3V2" />
          <path d="M3 5.2C4.2 3.8 6 3 8.2 3A4.8 4.8 0 0 1 13 7.8c0 2.7-2.1 4.7-4.9 4.7H6.5" />
        </svg>
      );
    case "clear":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M3 4.5h10" />
          <path d="M6 4.5V3h4v1.5" />
          <path d="M5 6.2v5.3" />
          <path d="M8 6.2v5.3" />
          <path d="M11 6.2v5.3" />
          <path d="M4 4.5 4.8 13h6.4l.8-8.5" />
        </svg>
      );
    case "area":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M3 6V3h3" />
          <path d="M10 3h3v3" />
          <path d="M13 10v3h-3" />
          <path d="M6 13H3v-3" />
          <rect height="4" rx="1" width="4" x="6" y="6" />
        </svg>
      );
    case "plus":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M8 3v10" />
          <path d="M3 8h10" />
        </svg>
      );
    case "minus":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M3 8h10" />
        </svg>
      );
    case "line":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M3 12 13 4" />
        </svg>
      );
    case "circle":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="4.5" />
        </svg>
      );
    case "pencil":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M3 13 4.2 9.8 10.8 3.2a1.4 1.4 0 0 1 2 2L6.2 11.8z" />
          <path d="M9.8 4.2 11.8 6.2" />
        </svg>
      );
    case "highlight":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="m5.5 7.5 5.2-5.2a1 1 0 0 1 1.4 0l1.6 1.6a1 1 0 0 1 0 1.4l-5.2 5.2z" />
          <path d="m5.5 7.5-2 2v2.8h2.8l2.2-1.8z" fill="currentColor" stroke="none" />
          <path d="M2.5 14h6" />
        </svg>
      );
    case "solid":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <rect height="8" rx="1.4" width="10" x="3" y="4" fill="currentColor" stroke="none" />
        </svg>
      );
    case "blur":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="4.8" fill="currentColor" stroke="none" style={{ filter: "blur(1.5px)" }} />
        </svg>
      );
    case "pixelate":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <g fill="currentColor" stroke="none">
            <path d="M2 2h3v3H2z M6.5 2h3v3h-3z M2 6.5h3v3H2z" />
            <path d="M11 2h3v3h-3z M6.5 6.5h3v3h-3z M2 11h3v3H2z" opacity=".68" />
            <path d="M11 6.5h3v3h-3z M6.5 11h3v3h-3z" opacity=".88" />
            <path d="M11 11h3v3h-3z" opacity=".45" />
          </g>
        </svg>
      );
    case "number":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <circle cx="8" cy="8" r="6" />
          <path d="m6.4 6.2 1.9-1.3v6.2m-2 0h4" />
        </svg>
      );
    case "redo":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M10 5h3V2" />
          <path d="M13 5.2C11.8 3.8 10 3 7.8 3A4.8 4.8 0 0 0 3 7.8c0 2.7 2.1 4.7 4.9 4.7h1.6" />
        </svg>
      );
    case "print":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <rect x="4.5" y="2.5" width="7" height="4" rx="0.8" />
          <path d="M4.5 11H3.8A1.8 1.8 0 0 1 2 9.2V7.8A1.8 1.8 0 0 1 3.8 6h8.4A1.8 1.8 0 0 1 14 7.8v1.4a1.8 1.8 0 0 1-1.8 1.8h-.7" />
          <rect x="4.5" y="9" width="7" height="4.5" rx="0.8" />
          <path d="M11.6 8h.1" />
        </svg>
      );
    case "open":
      return (
        <svg aria-hidden="true" viewBox="0 0 16 16">
          <path d="M9 3h4v4" />
          <path d="M13 3 7.5 8.5" />
          <rect x="3" y="5" width="8" height="8" rx="1.4" />
        </svg>
      );
    default:
      return null;
  }
}

export function OverlayToolbarButton({
  active = false,
  autoFocus = false,
  compact = false,
  disabled = false,
  icon,
  label,
  onClick,
  pressed,
  title,
  tone = "ghost",
}: OverlayToolbarButtonProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipId = useId();
  const [showTooltip, setShowTooltip] = useState(false);
  const [tooltipPosition, setTooltipPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const className = [
    "overlay-button",
    active
      ? "overlay-button--active"
      : tone === "accent"
        ? "overlay-button--accent"
        : tone === "primary"
          ? "overlay-button--primary"
          : tone === "danger"
            ? "overlay-button--danger"
            : "overlay-button--ghost",
    compact || !label ? "overlay-button--icon-only" : "",
  ]
    .filter(Boolean)
    .join(" ");

  useLayoutEffect(() => {
    if (!showTooltip) {
      setTooltipPosition(null);
      return;
    }

    const button = buttonRef.current;
    const tooltip = tooltipRef.current;

    if (!button || !tooltip) {
      return;
    }

    const buttonBounds = button.getBoundingClientRect();
    const tooltipBounds = tooltip.getBoundingClientRect();
    const edgeMargin = 8;
    const offset = 8;
    const isVerticalTool = Boolean(
      button.closest(".flameshot-toolbar--tools"),
    );

    let left: number;
    let top: number;

    if (isVerticalTool) {
      const fitsRight =
        buttonBounds.right + offset + tooltipBounds.width <=
        window.innerWidth - edgeMargin;

      left = fitsRight
        ? buttonBounds.right + offset
        : buttonBounds.left - offset - tooltipBounds.width;
      top =
        buttonBounds.top +
        (buttonBounds.height - tooltipBounds.height) / 2;
    } else {
      const fitsAbove =
        buttonBounds.top - offset - tooltipBounds.height >= edgeMargin;

      left =
        buttonBounds.left +
        (buttonBounds.width - tooltipBounds.width) / 2;
      top = fitsAbove
        ? buttonBounds.top - offset - tooltipBounds.height
        : buttonBounds.bottom + offset;
    }

    const nextPosition = {
      left: Math.round(
        Math.max(
          edgeMargin,
          Math.min(left, window.innerWidth - tooltipBounds.width - edgeMargin),
        ),
      ),
      top: Math.round(
        Math.max(
          edgeMargin,
          Math.min(top, window.innerHeight - tooltipBounds.height - edgeMargin),
        ),
      ),
    };

    setTooltipPosition((currentPosition) =>
      currentPosition?.left === nextPosition.left &&
      currentPosition.top === nextPosition.top
        ? currentPosition
        : nextPosition,
    );
  });

  return (
    <>
      <button
        autoFocus={autoFocus}
        aria-describedby={showTooltip ? tooltipId : undefined}
        aria-label={title}
        aria-pressed={pressed}
        className={className}
        disabled={disabled}
        onBlur={() => setShowTooltip(false)}
        onClick={() => {
          setShowTooltip(false);
          onClick();
        }}
        onFocus={() => setShowTooltip(true)}
        onMouseEnter={() => setShowTooltip(true)}
        onMouseLeave={() => setShowTooltip(false)}
        ref={buttonRef}
        type="button"
      >
        <span className="overlay-button__icon">
          <OverlayToolbarIcon name={icon} />
        </span>
        {label ? <span className="overlay-button__label">{label}</span> : null}
      </button>

      {showTooltip && typeof document !== "undefined"
        ? createPortal(
            <div
              className="overlay-tooltip"
              id={tooltipId}
              ref={tooltipRef}
              role="tooltip"
              style={
                tooltipPosition
                  ? { left: tooltipPosition.left, top: tooltipPosition.top }
                  : { left: 0, top: 0, visibility: "hidden" }
              }
            >
              {title}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
