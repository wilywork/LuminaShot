import { t } from "../../../i18n";
import { useState, useEffect } from "react";
import {
  closeWindow,
  isWindowMaximized,
  minimizeWindow,
  startDraggingWindow,
  toggleMaximizeWindow,
} from "../../../lib/captureWindow";

interface TopBarProps {
  onOpenSettings: () => void;
  onOpenClipboardHistory?: () => void;
  isClipboardEnabled?: boolean;
  theme?: "dark" | "light";
  onToggleTheme?: () => void;
}

export function TopBar({
  onOpenSettings,
  onOpenClipboardHistory,
  isClipboardEnabled = false,
  theme = "dark",
  onToggleTheme,
}: TopBarProps) {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    async function updateMaximizedState() {
      const max = await isWindowMaximized();
      setIsMaximized(max);
    }

    updateMaximizedState();

    function handleResize() {
      updateMaximizedState();
    }

    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  async function handleMinimize() {
    await minimizeWindow();
  }

  async function handleToggleMaximize() {
    const nextMax = await toggleMaximizeWindow();
    setIsMaximized(nextMax);
  }

  async function handleClose() {
    await closeWindow();
  }

  async function handleDoubleClick(e: React.MouseEvent) {
    if ((e.target as HTMLElement).closest("button, a, input, select, textarea, .lumina-topbar__actions")) {
      return;
    }
    await handleToggleMaximize();
  }

  async function handleMouseDown(e: React.MouseEvent) {
    if (e.button !== 0) {
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest("button, input, select, textarea, a, .lumina-topbar__actions, .lumina-top-btn")) {
      return;
    }
    await startDraggingWindow();
  }

  return (
    <header
      className="lumina-topbar"
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
    >
      <div className="lumina-topbar__brand" data-tauri-drag-region>
        <img className="lumina-topbar__logo" src="./luminashot-mark.svg" alt="" draggable={false} />
        <span className="lumina-topbar__title" data-tauri-drag-region style={{ pointerEvents: "none" }}>
          LuminaShot
        </span>
      </div>

      <div
        className="lumina-topbar__actions"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        {/* Clipboard History Button */}
        {onOpenClipboardHistory && isClipboardEnabled && (
          <button
            className="lumina-top-btn"
            onClick={onOpenClipboardHistory}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            title={t("Histórico do Clipboard (Win+V)")}
            type="button"
            aria-label={t("Histórico do Clipboard")}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
              <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
              <line x1="9" y1="12" x2="15" y2="12" />
              <line x1="9" y1="16" x2="13" y2="16" />
            </svg>
          </button>
        )}

        {/* Settings Button */}
        <button
          className="lumina-top-btn"
          onClick={onOpenSettings}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          title={t("Configurações")}
          type="button"
          aria-label={t("Configurações")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>

        {/* Theme Toggle Button */}
        <button
          className="lumina-top-btn"
          onClick={onToggleTheme}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          title={theme === "dark" ? t("Alternar para tema claro") : t("Alternar para tema escuro")}
          type="button"
          aria-label={t("Alternar tema")}
        >
          {theme === "dark" ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <circle cx="12" cy="12" r="5" />
              <line x1="12" y1="1" x2="12" y2="3" />
              <line x1="12" y1="21" x2="12" y2="23" />
              <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
              <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
              <line x1="1" y1="12" x2="3" y2="12" />
              <line x1="21" y1="12" x2="23" y2="12" />
              <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
              <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
            </svg>
          )}
        </button>

        {/* Minimize Button */}
        <button
          className="lumina-top-btn"
          onClick={handleMinimize}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          title={t("Minimizar")}
          type="button"
          aria-label={t("Minimizar")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>

        {/* Maximize / Restore Button */}
        <button
          className="lumina-top-btn"
          onClick={handleToggleMaximize}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          title={isMaximized ? t("Restaurar") : t("Maximizar")}
          type="button"
          aria-label={isMaximized ? t("Restaurar") : t("Maximizar")}
        >
          {isMaximized ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="7" y="7" width="13" height="13" rx="2" />
              <path d="M4 17V5a2 2 0 0 1 2-2h12" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="4" y="4" width="16" height="16" rx="2" />
            </svg>
          )}
        </button>

        {/* Close Button */}
        <button
          className="lumina-top-btn lumina-top-btn--close"
          onClick={handleClose}
          onMouseDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          title={t("Fechar")}
          type="button"
          aria-label={t("Fechar")}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>
    </header>
  );
}
