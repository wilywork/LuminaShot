import { nativeMessage } from "../i18n/native";
import { t } from "../i18n";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { ClipboardPrivacyControls } from "../features/studio/components/ClipboardPrivacyControls";
import { clipboardTitle, useClipboardHistoryView } from "../lib/useClipboardHistoryView";
import {
  ExternalLink,
  FileText,
  Pin,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  clearClipboardHistory,
  copyClipboardItem,
  DEFAULT_CLIPBOARD_CONFIG,
  deleteClipboardItem,
  getClipboardHistoryConfig,
  onClipboardConfigUpdated,
  onClipboardWindowShown,
  openClipboardHistoryUrl,
  openClipboardImageInEditor,
  pasteClipboardItem,
  setClipboardHistoryConfig,
  togglePinClipboardItem,
} from "../lib/clipboardHistory";
import type {
  ClipboardHistoryConfig,
  ClipboardItem,
} from "../types/luminashot";

export function ClipboardOverlayApp() {
  const [config, setConfig] = useState<ClipboardHistoryConfig>(DEFAULT_CLIPBOARD_CONFIG);
  const [actionError, setActionError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [showSettings, setShowSettings] = useState(false);
  const [loading, setLoading] = useState(true);

  const listRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const nativeDragRef = useRef<{ blurred: boolean } | null>(null);
  const { items: filteredItems, setItems, error } = useClipboardHistoryView(
    config.enabled, searchQuery, false, nativeDragRef,
  );

  // Close / hide window immediately
  function closeWindow() {
    nativeDragRef.current = null;
    setItems([]);
    setSearchQuery("");
    setSelectedIndex(0);
    try {
      const win = getCurrentWebviewWindow();
      void win.hide();
    } catch {
      window.close();
    }
  }

  useEffect(() => {
    let disposed = false;
    const refreshConfig = () => {
      void getClipboardHistoryConfig().then((loaded) => {
        if (!disposed) {
          setConfig(loaded);
          setLoading(false);
        }
      });
    };
    const listener = onClipboardConfigUpdated(refreshConfig);
    void listener.then(refreshConfig).catch(() => {
      if (!disposed) setLoading(false);
    });
    return () => {
      disposed = true;
      void listener.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;

    const win = getCurrentWebviewWindow();
    let disposed = false;
    let blurTimer: ReturnType<typeof setTimeout> | undefined;
    const unlisten = win.onFocusChanged(({ payload: focused }) => {
      if (disposed) return;
      clearTimeout(blurTimer);
      blurTimer = undefined;
      if (focused) {
        if (nativeDragRef.current?.blurred) nativeDragRef.current = null;
        searchInputRef.current?.focus({ preventScroll: true });
        return;
      }
      // The window manager can hold focus for the entire native drag.
      if (nativeDragRef.current) {
        nativeDragRef.current.blurred = true;
        return;
      }

      const pendingBlur = setTimeout(() => {
        void win.isFocused().then((active) => {
          if (!disposed && blurTimer === pendingBlur && !active && nativeDragRef.current === null) {
            closeWindow();
          }
        }).catch(() => undefined);
      }, 120);
      blurTimer = pendingBlur;
    }).catch((error) => {
      console.error("Failed to subscribe to clipboard window focus:", error);
      return () => {};
    });
    const unlistenShown = onClipboardWindowShown(() => {
      if (disposed) return;
      clearTimeout(blurTimer);
      blurTimer = undefined;
      nativeDragRef.current = null;
      setSearchQuery("");
      setSelectedIndex(0);
    }).catch((error) => {
      console.error("Failed to subscribe to clipboard window show:", error);
      return () => {};
    });

    return () => {
      disposed = true;
      clearTimeout(blurTimer);
      void unlisten.then((stopListening) => stopListening());
      void unlistenShown.then((stopListening) => stopListening()).catch(() => undefined);
    };
  }, []);

  function handleHeaderMouseDown(event: MouseEvent<HTMLElement>) {
    if (event.button !== 0 || !("__TAURI_INTERNALS__" in window)) return;
    if ((event.target as Element).closest(".lumina-topbar__actions")) return;

    event.preventDefault();
    const drag = { blurred: false };
    nativeDragRef.current = drag;
    void getCurrentWebviewWindow().startDragging().catch((error) => {
      if (nativeDragRef.current === drag) finishNativeDrag();
      console.error("Failed to start clipboard window drag:", error);
    });
  }

  function finishNativeDrag() {
    const drag = nativeDragRef.current;
    if (!drag) return;
    if (!drag.blurred) {
      nativeDragRef.current = null;
      return;
    }
    void getCurrentWebviewWindow().isFocused().then((focused) => {
      if (nativeDragRef.current !== drag) return;
      nativeDragRef.current = null;
      if (!focused) closeWindow();
    }).catch(() => {
      if (nativeDragRef.current === drag) closeWindow();
    });
  }

  // Pinned items always stay on top; the sort is stable so recency order is
  // kept inside each group (the backend applies the same ordering).
  // Keep selected index valid
  useEffect(() => {
    setSelectedIndex(0);
  }, [searchQuery]);

  useEffect(() => {
    setSelectedIndex((index) => Math.max(0, Math.min(index, filteredItems.length - 1)));
  }, [filteredItems.length]);

  // Scroll active item into view
  useEffect(() => {
    if (!listRef.current) return;
    const selectedEl = listRef.current.children[selectedIndex] as HTMLElement | undefined;
    if (selectedEl) {
      selectedEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }, [selectedIndex]);

  async function applyConfig(next: ClipboardHistoryConfig) {
    setActionError("");
    try {
      await setClipboardHistoryConfig(next);
    } catch (error) {
      setActionError(String(error));
    }
  }

  // Config toggles
  async function handleEnableHistory() {
    const updated = { ...config, enabled: true, paused: false };
    await applyConfig(updated);
  }

  async function handleTogglePause() {
    const updated = { ...config, paused: !config.paused };
    await applyConfig(updated);
  }

  // Instant Select & Paste/Copy (0ms UI latency)
  async function handleSelect(item: ClipboardItem, onlyCopy = false) {
    const shouldAutoPaste = !onlyCopy && !!config.autoPaste;

    if (shouldAutoPaste) {
      // The backend hands focus back to the previously active app *before*
      // hiding this window. Hiding it here first made Windows activate an
      // arbitrary window, so the simulated Ctrl+V landed nowhere.
      try {
        await pasteClipboardItem(item.id);
      } catch (err) {
        console.error("Failed to paste clipboard item:", err);
        closeWindow();
      }
      return;
    }

    try {
      await copyClipboardItem(item.id);
      closeWindow();
    } catch (err) {
      console.error("Failed to copy clipboard item:", err);
    }
  }

  async function handleTogglePin(item: ClipboardItem, e: React.MouseEvent) {
    e.stopPropagation();
    try {
      const newPin = await togglePinClipboardItem(item.id);
      setItems((prev) =>
        prev.map((it) => (it.id === item.id ? { ...it, pinned: newPin } : it)),
      );
    } catch (err) {
      console.error("Failed to toggle pin:", err);
    }
  }

  async function handleDelete(item: ClipboardItem, e: React.MouseEvent) {
    e.stopPropagation();
    try {
      await deleteClipboardItem(item.id);
      setItems((prev) => prev.filter((it) => it.id !== item.id));
    } catch (err) {
      console.error("Failed to delete item:", err);
    }
  }

  async function handleClearAll() {
    try {
      await clearClipboardHistory(true);
      setItems((prev) => prev.filter((it) => it.pinned));
    } catch (err) {
      console.error("Failed to clear history:", err);
    }
  }

  async function handleOpenUrl(id: string, e: React.MouseEvent) {
    e.stopPropagation();
    try {
      await openClipboardHistoryUrl(id);
    } catch {
      setActionError(t("Não foi possível abrir o link."));
    }
  }

  async function handleEditInLuminaShot(item: ClipboardItem, e: React.MouseEvent) {
    e.stopPropagation();
    try {
      await openClipboardImageInEditor(item.id);
      closeWindow();
    } catch (err) {
      console.error("Failed to send image to editor:", err);
    }
  }

  // Comprehensive keyboard handling (Escape, 1-9 shortcuts, Arrows, Delete, Pin)
  function handleListKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    // 1. Escape: if search has text, clear search; otherwise close
    if (e.key === "Escape") {
      e.preventDefault();
      if (searchQuery) {
        setSearchQuery("");
      } else {
        closeWindow();
      }
      return;
    }

    // 2. Fast 1-9 direct paste (when search is empty, or with Alt+1..9)
    const isSearchEmpty = !searchQuery.trim();
    if ((isSearchEmpty || e.altKey) && e.key >= "1" && e.key <= "9") {
      const numIndex = parseInt(e.key, 10) - 1;
      if (filteredItems[numIndex]) {
        e.preventDefault();
        void handleSelect(filteredItems[numIndex], e.shiftKey);
        return;
      }
    }

    // 3. Navigation
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => Math.max(0, Math.min(prev + 1, filteredItems.length - 1)));
      return;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => Math.max(prev - 1, 0));
      return;
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filteredItems[selectedIndex]) {
        void handleSelect(filteredItems[selectedIndex], e.shiftKey);
      }
      return;
    }

    // 4. Delete: Shift+Delete, Ctrl+Delete, Ctrl+D, or Delete when input is not typing text
    const isDeleteCombo = e.key === "Delete" || (e.shiftKey && e.key === "Delete") || (e.ctrlKey && e.key === "Delete") || (e.ctrlKey && e.key.toLowerCase() === "d");
    if (isDeleteCombo) {
      const current = filteredItems[selectedIndex];
      if (current) {
        e.preventDefault();
        void deleteClipboardItem(current.id).catch((error) => setActionError(String(error)));
        return;
      }
    }

    // 5. Toggle Pin: Ctrl+P or (P when search is empty or input unfocused)
    const isPinCombo = (e.ctrlKey && e.key.toLowerCase() === "p") || (e.key.toLowerCase() === "p" && document.activeElement !== searchInputRef.current);
    if (isPinCombo) {
      const current = filteredItems[selectedIndex];
      if (current) {
        e.preventDefault();
        void togglePinClipboardItem(current.id).then((newPin) => {
          setItems((prev) =>
            prev.map((it) => (it.id === current.id ? { ...it, pinned: newPin } : it)),
          );
        }).catch((error) => setActionError(String(error)));
        return;
      }
    }
  }

  if (loading) {
    return (
      <div className="clip-empty-state">
        <span style={{ fontSize: "0.82rem", color: "var(--lumina-text-muted)" }}>
          {t("Carregando histórico...")}
        </span>
      </div>
    );
  }

  return (
    <div
      className="clip-overlay-root"
      onPointerDownCapture={finishNativeDrag}
      onPointerUp={finishNativeDrag}
      onPointerMove={(event) => {
        // Native dragging can consume the release before it reaches the webview.
        if ((event.buttons & 1) === 0) finishNativeDrag();
      }}
      onKeyDown={handleListKeyDown}
      tabIndex={0}
    >
      <header className="lumina-topbar clip-overlay-topbar" onMouseDown={handleHeaderMouseDown}>
        <div className="lumina-topbar__brand">
          <img className="lumina-topbar__logo" src="./luminashot-mark.svg" alt="" draggable={false} />
          <span className="lumina-topbar__title" title={t("Área de Transferência")}>
            {t("Área de Transferência")}
          </span>
        </div>

        <div className="lumina-topbar__actions">
          {config.enabled && (
            <>
              {/* Pause/Resume Button */}
              <button
                type="button"
                className="lumina-top-btn"
                onClick={handleTogglePause}
                title={config.paused ? t("Retomar histórico da área de transferência") : t("Pausar histórico da área de transferência")}
                aria-label={t("Pausar")}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  {config.paused ? (
                    <polygon points="5 3 19 12 5 21 5 3" fill="currentColor" />
                  ) : (
                    <>
                      <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" />
                      <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" />
                    </>
                  )}
                </svg>
              </button>

              {/* Clear History Button */}
              <button
                type="button"
                className="lumina-top-btn"
                onClick={handleClearAll}
                title={t("Limpar histórico (mantém itens fixados)")}
                disabled={filteredItems.length === 0}
                aria-label={t("Limpar")}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                </svg>
              </button>

              {/* Settings Button */}
              <button
                type="button"
                className="lumina-top-btn"
                onClick={() => setShowSettings(!showSettings)}
                title={t("Configurações rápidas")}
                aria-label={t("Configurações")}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
            </>
          )}

          {/* Close Button matching LuminaShot TopBar */}
          <button
            type="button"
            className="lumina-top-btn lumina-top-btn--close"
            onClick={closeWindow}
            title={t("Fechar (Esc)")}
            aria-label={t("Fechar")}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </header>
      {(error || actionError) && <p className="clip-privacy-feedback" role="alert">{nativeMessage(error || actionError || "")}</p>}

      {/* Main Body */}
      {!config.enabled ? (
        /* Disabled Onboarding */
        <div className="clip-onboarding-box">
          <div className="clip-onboarding-icon-ring">
            <svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
              <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
            </svg>
          </div>
          <h2 className="clip-onboarding-title">{t("Histórico Desativado")}</h2>
          <p className="clip-onboarding-desc">
            {t("Salve vários textos, imagens, links e códigos copiados para colar quando quiser.")}
          </p>
          <button
            type="button"
            className="lumina-btn-primary"
            onClick={handleEnableHistory}
            style={{ padding: "8px 20px", display: "inline-flex", alignItems: "center", gap: "6px" }}
          >
            <Sparkles size={15} />
            <span>{t("Ativar Histórico Agora")}</span>
          </button>
          <span className="clip-onboarding-hint">
            {t("Configure a duração do histórico nas opções de privacidade.")}
          </span>
        </div>
      ) : showSettings ? (
        /* Quick Settings Panel */
        <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px", overflowY: "auto", flex: 1 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid var(--lumina-border)", paddingBottom: "8px" }}>
            <span style={{ fontSize: "0.82rem", fontWeight: 600, color: "var(--lumina-text-primary)" }}>{t("Opções do Histórico")}</span>
            <button
              type="button"
              onClick={() => setShowSettings(false)}
              className="lumina-btn-secondary"
              style={{ padding: "3px 8px", fontSize: "0.72rem" }}
            >
              {t("Voltar")}
            </button>
          </div>

          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.04)", cursor: "pointer" }}>
            <div>
              <span style={{ fontSize: "0.8rem", color: "var(--lumina-text-primary)", display: "block" }}>{t("Colar automaticamente")}</span>
              <span style={{ fontSize: "0.7rem", color: "var(--lumina-text-muted)" }}>{t("Cola direto no app ativo ao selecionar (Enter)")}</span>
            </div>
            <input
              type="checkbox"
              checked={!!config.autoPaste}
              onChange={(e) => {
                const next = { ...config, autoPaste: e.target.checked };
                void applyConfig(next);
              }}
              style={{ cursor: "pointer" }}
            />
          </label>

          <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.04)", cursor: "pointer" }}>
            <span style={{ fontSize: "0.8rem", color: "var(--lumina-text-primary)" }}>{t("Limpar histórico ao sair")}</span>
            <input
              type="checkbox"
              checked={config.clearOnExit}
              onChange={(e) => {
                const next = { ...config, clearOnExit: e.target.checked };
                void applyConfig(next);
              }}
              style={{ cursor: "pointer" }}
            />
          </label>

          <div style={{ display: "flex", flexDirection: "column", gap: "6px", padding: "10px", borderRadius: "8px", background: "rgba(255, 255, 255, 0.04)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.8rem", color: "var(--lumina-text-primary)" }}>
              <span>{t("Limite de itens")}</span>
              <strong style={{ color: "var(--lumina-accent)" }}>{config.maxItems}</strong>
            </div>
            <div style={{ display: "flex", gap: "6px", marginTop: "4px" }}>
              {[25, 50, 100].map((limit) => (
                <button
                  key={limit}
                  type="button"
                  onClick={() => {
                    const next = { ...config, maxItems: limit };
                    void applyConfig(next);
                  }}
                  className={config.maxItems === limit ? "lumina-btn-primary" : "lumina-btn-secondary"}
                  style={{ flex: 1, padding: "4px 0", justifyContent: "center" }}
                >
                  {limit}
                </button>
              ))}
            </div>
          </div>

          <ClipboardPrivacyControls config={config} />

          <button
            type="button"
            onClick={async () => {
              const next = { ...config, enabled: false };
              await applyConfig(next);
              setShowSettings(false);
            }}
            className="lumina-btn-danger"
            style={{ padding: "8px", justifyContent: "center", marginTop: "8px" }}
          >
            {t("Desativar Histórico")}
          </button>
        </div>
      ) : (
        /* Active View */
        <>
          {/* Toolbar using LuminaShot styles (full width search, no classification tabs) */}
          <div className="lumina-modal-toolbar" style={{ padding: "8px 12px", borderBottom: "1px solid var(--lumina-border)" }}>
            <div className="lumina-search-input-wrap" style={{ width: "100%" }}>
              <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="11" cy="11" r="8" />
                <line x1="21" y1="21" x2="16.65" y2="16.65" />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("Pesquisar histórico...")}
                maxLength={512}
                className="lumina-search-input"
                autoFocus
              />
              {searchQuery && (
                <button
                  type="button"
                  className="lumina-clear-search-btn"
                  onClick={() => setSearchQuery("")}
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* List */}
          <div ref={listRef} className="clip-list-container" style={{ padding: "10px 12px" }}>
            {filteredItems.length === 0 ? (
              <div className="clip-empty-state">
                <svg className="clip-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                  <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
                </svg>
                <p className="clip-empty-title">{t("Nenhum item encontrado")}</p>
                <span className="clip-empty-sub">
                  {searchQuery ? t("Tente buscar por outro termo.") : t("Copie algo (Ctrl + C) para aparecer aqui.")}
                </span>
              </div>
            ) : (
              filteredItems.map((item, index) => {
                const isSelected = selectedIndex === index;

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      void handleSelect(item);
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    className={`clip-row ${item.pinned ? "clip-row--pinned" : ""} ${
                      isSelected ? "clip-row--selected" : ""
                    }`}
                  >
                    {/* Visual Leading Box */}
                    <div className="clip-row-leading">
                      {item.kind === "image" ? (
                        <img
                          src={item.thumbnail}
                          alt={clipboardTitle(item)}
                          className="clip-row-thumb"
                          loading="lazy"
                        />
                      ) : (
                        <FileText size={15} />
                      )}
                    </div>

                    {/* Quick Number Shortcut Badge (1-9) */}
                    {index < 9 && (
                      <span className="clip-row-badge-num" title={t("Atalho: {0}", index + 1)}>
                        {index + 1}
                      </span>
                    )}

                    {/* Center Info */}
                    <div className="clip-row-body">
                      <div className="clip-row-title">
                        {clipboardTitle(item)}
                      </div>
                      <div className="clip-row-meta">
                        <span>
                          {item.kind === "image"
                            ? `${item.width || "?"} × ${item.height || "?"} • ${Math.round(item.byteSize / 1024)} KB`
                            : item.preview.length === 1 ? t("1 caractere") : t("{0} caracteres", item.preview.length)}
                        </span>
                      </div>
                    </div>

                    {/* Trailing Actions */}
                    <div className="clip-row-trailing">
                      <div className="clip-row-actions">
                        {item.kind === "image" && (
                          <button
                            type="button"
                            className="clip-icon-btn clip-icon-btn--primary"
                            onClick={(e) => handleEditInLuminaShot(item, e)}
                            title={t("Editar no LuminaShot")}
                          >
                            <Sparkles size={12} />
                            <span>{t("Editar")}</span>
                          </button>
                        )}

                        {item.kind === "url" && (
                          <button
                            type="button"
                            className="clip-icon-btn"
                            onClick={(e) => handleOpenUrl(item.id, e)}
                            title={t("Abrir no navegador")}
                          >
                            <ExternalLink size={12} />
                          </button>
                        )}

                        <button
                          type="button"
                          className={`clip-icon-btn ${item.pinned ? "clip-icon-btn--pinned" : ""}`}
                          onClick={(e) => handleTogglePin(item, e)}
                          title={item.pinned ? t("Desafixar") : t("Fixar")}
                        >
                          <Pin size={12} fill={item.pinned ? "currentColor" : "none"} />
                        </button>

                        <button
                          type="button"
                          className="clip-icon-btn clip-icon-btn--danger"
                          onClick={(e) => handleDelete(item, e)}
                          title={t("Excluir")}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Status footer */}
          <footer className="clip-overlay-footer">
            <span>
              {filteredItems.length} {filteredItems.length === 1 ? "item" : t("itens")}
            </span>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <span><strong>Enter</strong> {t("colar")}</span>
              <span>•</span>
              <span><strong>1-9</strong> {t("rápido")}</span>
              <span>•</span>
              <span><strong>Shift+Del</strong> {t("excluir")}</span>
              <span>•</span>
              <span><strong>Ctrl+P</strong> {t("fixar")}</span>
              <span>•</span>
              <span><strong>Esc</strong> {t("fechar")}</span>
            </div>
          </footer>
        </>
      )}
    </div>
  );
}
