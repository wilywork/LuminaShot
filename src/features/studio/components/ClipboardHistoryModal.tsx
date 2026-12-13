import { nativeMessage } from "../../../i18n/native";
import { t } from "../../../i18n";
import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  Pin,
  Sparkles,
  Trash2,
} from "lucide-react";
import { clipboardTitle, useClipboardHistoryView } from "../../../lib/useClipboardHistoryView";
import {
  clearClipboardHistory,
  copyClipboardItem,
  deleteClipboardItem,
  getClipboardHistoryImage,
  openClipboardHistoryUrl,
  togglePinClipboardItem,
} from "../../../lib/clipboardHistory";
import { startDraggingWindow } from "../../../lib/captureWindow";
import type {
  ClipboardHistoryConfig,
  ClipboardItem,
} from "../../../types/luminashot";

interface ClipboardHistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: ClipboardHistoryConfig;
  onUpdateConfig: (nextConfig: ClipboardHistoryConfig) => void;
  onEditImage?: (dataUrl: string, width?: number, height?: number) => void;
  onNotice?: (message: string) => void;
}

export function ClipboardHistoryModal({
  isOpen,
  onClose,
  config,
  onUpdateConfig,
  onEditImage,
  onNotice,
}: ClipboardHistoryModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const { items: filteredItems, setItems, error } = useClipboardHistoryView(isOpen && config.enabled, searchQuery, true);
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  const [toastNotice, setToastNotice] = useState<string | null>(null);

  useEffect(() => {
    const clearSearch = () => setSearchQuery("");
    window.addEventListener("blur", clearSearch);
    if (!isOpen) clearSearch();
    return () => window.removeEventListener("blur", clearSearch);
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  async function handleMouseDown(e: React.MouseEvent) {
    if (e.button !== 0) {
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest("button, input, select, textarea, a, .lumina-modal-header-actions, .clip-action-btn")) {
      return;
    }
    await startDraggingWindow();
  }

  async function handleEnable() {
    const next = { ...config, enabled: true, paused: false };
    onUpdateConfig(next);
  }

  async function handleTogglePause() {
    const next = { ...config, paused: !config.paused };
    onUpdateConfig(next);
  }

  async function handleCopy(item: ClipboardItem) {
    try {
      await copyClipboardItem(item.id);

      setCopiedItemId(item.id);
      const noticeText = item.kind === "image"
        ? t("Imagem copiada para a área de transferência!")
        : t("Item copiado para a área de transferência!");
      setToastNotice(noticeText);

      if (onNotice) {
        onNotice(noticeText);
      }

      setTimeout(() => setCopiedItemId(null), 1500);
      setTimeout(() => setToastNotice(null), 2500);
    } catch (err) {
      console.error("Failed to copy item:", err);
      setToastNotice(t("Não foi possível copiar. Tente novamente."));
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
    if (!window.confirm(t("Deseja realmente limpar o histórico? (Itens fixados serão mantidos)"))) {
      return;
    }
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
      setToastNotice(t("Não foi possível abrir o link."));
    }
  }

  return (
    <div className="lumina-modal-overlay" onClick={onClose}>
      <div
        className="lumina-modal lumina-clipboard-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header with LuminaShot layout & window dragging */}
        <div
          className="lumina-modal-header"
          data-tauri-drag-region
          onMouseDown={handleMouseDown}
          style={{ cursor: "move" }}
        >
          <div className="lumina-modal-title-group" data-tauri-drag-region style={{ pointerEvents: "none" }}>
            <h2 className="lumina-modal-title" style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <div
                style={{
                  width: "24px",
                  height: "24px",
                  borderRadius: "6px",
                  background: "rgba(124, 58, 237, 0.25)",
                  border: "1px solid rgba(124, 58, 237, 0.4)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#a78bfa",
                }}
              >
                <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                  <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
                </svg>
              </div>
              <span>{t("Histórico da Área de Transferência")}</span>
            </h2>
            <span className="lumina-modal-subtitle">
              {config.enabled
                ? `${filteredItems.length} ${filteredItems.length === 1 ? t("item registrado") : t("itens registrados")}`
                : t("Funcionalidade atualmente desativada")}
            </span>
          </div>

          <div className="lumina-modal-header-actions" onMouseDown={(e) => e.stopPropagation()}>
            {config.enabled && (
              <>
                {/* Pause Button - matching lumina-btn-secondary */}
                <button
                  type="button"
                  className="lumina-btn-secondary"
                  onClick={handleTogglePause}
                  title={config.paused ? t("Retomar gravação de itens copiados") : t("Pausar gravação temporariamente")}
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8">
                    {config.paused ? (
                      <polygon points="5 3 19 12 5 21 5 3" fill="currentColor" />
                    ) : (
                      <>
                        <rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor" />
                        <rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor" />
                      </>
                    )}
                  </svg>
                  <span>{config.paused ? t("Retomar") : t("Pausar")}</span>
                </button>

                {/* Clear Button - matching lumina-btn-danger */}
                {filteredItems.length > 0 && (
                  <button
                    type="button"
                    className="lumina-btn-danger"
                    onClick={handleClearAll}
                    title={t("Limpar todos os itens não fixados")}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8">
                      <polyline points="3 6 5 6 21 6" />
                      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                    </svg>
                    <span>{t("Limpar Histórico")}</span>
                  </button>
                )}
              </>
            )}

            {/* Close Button - matching lumina-modal-close-btn */}
            <button
              type="button"
              className="lumina-modal-close-btn"
              onClick={onClose}
              aria-label={t("Fechar")}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {error && <p className="clip-privacy-feedback" role="alert">{nativeMessage(error)}</p>}
        {/* Modal Content */}
        {!config.enabled ? (
          /* Onboarding State */
          <div className="clip-onboarding-box">
            <div className="clip-onboarding-icon-ring">
              <svg viewBox="0 0 24 24" width="38" height="38" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
              </svg>
            </div>
            <h3 className="clip-onboarding-title">
              {t("Histórico da Área de Transferência Desativado")}
            </h3>
            <p className="clip-onboarding-desc">
              {t("Salve automaticamente seus múltiplos textos, capturas de tela, links e códigos copiados no sistema para colar quando quiser.")}
            </p>
            <button
              type="button"
              className="clip-onboarding-btn"
              onClick={handleEnable}
            >
              <Sparkles size={16} />
              <span>{t("Ativar Histórico Agora")}</span>
            </button>
            <span className="clip-onboarding-hint">
              {t("Defina a duração do histórico nas configurações de privacidade.")}
            </span>
          </div>
        ) : (
          <>
            {/* Toolbar: Full-width search bar (no classification tabs) */}
            <div className="lumina-modal-toolbar" style={{ padding: "10px 16px" }}>
              <div className="lumina-search-input-wrap" style={{ width: "100%" }}>
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <input
                  type="text"
                  className="lumina-search-input"
                  placeholder={t("Pesquisar histórico...")}
                  maxLength={512}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button
                    type="button"
                    className="lumina-clear-search-btn"
                    onClick={() => setSearchQuery("")}
                    title={t("Limpar busca")}
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>

            {/* Items List */}
            <div className="clip-list-container">
              {filteredItems.length === 0 ? (
                <div className="clip-empty-state">
                  <svg className="clip-empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
                    <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
                  </svg>
                  <p className="clip-empty-title">{t("Nenhum item encontrado")}</p>
                  <span className="clip-empty-sub">
                    {searchQuery
                      ? t("Nenhum resultado corresponde à sua pesquisa.")
                      : t("Pressione Ctrl + C em qualquer texto ou imagem para salvar no histórico.")}
                  </span>
                </div>
              ) : (
                filteredItems.map((item) => (
                  <div
                    key={item.id}
                    className={`clip-row ${item.pinned ? "clip-row--pinned" : ""} ${
                      copiedItemId === item.id ? "clip-row--copied" : ""
                    }`}
                    onClick={() => handleCopy(item)}
                    onMouseDown={(e) => e.stopPropagation()}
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
                      {copiedItemId === item.id ? (
                        <span className="clip-copied-badge">
                          <Check size={12} />
                          {t("Copiado!")}
                        </span>
                      ) : null}

                      <div className="clip-row-actions">
                        {item.kind === "image" && onEditImage && (
                          <button
                            type="button"
                            className="clip-icon-btn clip-icon-btn--primary"
                            onClick={(e) => {
                              e.stopPropagation();
                              void getClipboardHistoryImage(item.id).then((image) => {
                                onEditImage(image.content, image.width, image.height);
                                onClose();
                              }).catch(() => setToastNotice(t("Não foi possível abrir a imagem.")));
                            }}
                            title={t("Editar no LuminaShot")}
                          >
                            <Sparkles size={13} />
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
                            <ExternalLink size={13} />
                          </button>
                        )}

                        <button
                          type="button"
                          className="clip-icon-btn"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleCopy(item);
                          }}
                          title={t("Copiar")}
                        >
                          <Copy size={13} />
                        </button>

                        <button
                          type="button"
                          className={`clip-icon-btn ${item.pinned ? "clip-icon-btn--pinned" : ""}`}
                          onClick={(e) => handleTogglePin(item, e)}
                          title={item.pinned ? t("Desafixar") : t("Fixar no topo")}
                        >
                          <Pin size={13} fill={item.pinned ? "currentColor" : "none"} />
                        </button>

                        <button
                          type="button"
                          className="clip-icon-btn clip-icon-btn--danger"
                          onClick={(e) => handleDelete(item, e)}
                          title={t("Excluir")}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </>
        )}

        {/* Prominent Toast Notice */}
        {toastNotice && (
          <div className="clip-toast-toast">
            <Check size={16} color="#34d399" />
            <span>{toastNotice}</span>
          </div>
        )}
      </div>
    </div>
  );
}
