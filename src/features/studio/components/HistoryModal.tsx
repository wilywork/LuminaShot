import { t } from "../../../i18n";
import { useState, useMemo } from "react";
import type { HistoryEntry } from "../../../types/luminashot";

interface HistoryModalProps {
  isOpen: boolean;
  onClose: () => void;
  history: HistoryEntry[];
  onHistoryCopy: (entry: HistoryEntry) => void;
  onHistoryReveal: (entry: HistoryEntry) => void;
  onHistoryEdit: (entry: HistoryEntry) => void;
  onHistoryDelete?: (id: string) => void;
  onHistoryClear?: () => void;
  onOpenCapturesFolder: () => void;
}

export function HistoryModal({
  isOpen,
  onClose,
  history,
  onHistoryCopy,
  onHistoryReveal,
  onHistoryEdit,
  onHistoryDelete,
  onHistoryClear,
  onOpenCapturesFolder,
}: HistoryModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterAction, setFilterAction] = useState<"all" | "saved" | "copied">("all");

  const filteredHistory = useMemo(() => {
    return history.filter((item) => {
      const matchesSearch =
        item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        item.createdAt.toLowerCase().includes(searchQuery.toLowerCase());
      const matchesFilter =
        filterAction === "all" || item.action === filterAction;
      return matchesSearch && matchesFilter;
    });
  }, [history, searchQuery, filterAction]);

  if (!isOpen) {
    return null;
  }

  return (
    <div className="lumina-modal-overlay" onClick={onClose}>
      <div className="lumina-modal lumina-history-modal" onClick={(e) => e.stopPropagation()}>
        <div className="lumina-modal-header">
          <div className="lumina-modal-title-group">
            <h2 className="lumina-modal-title">{t("Histórico Completo de Capturas")}</h2>
            <span className="lumina-modal-subtitle">
              {history.length} {history.length === 1 ? t("captura registrada") : t("capturas registradas")}
            </span>
          </div>

          <div className="lumina-modal-header-actions">
            <button
              type="button"
              className="lumina-btn-secondary"
              onClick={onOpenCapturesFolder}
              title={t("Abrir pasta de capturas no explorador")}
            >
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
              </svg>
              <span>{t("Abrir Pasta")}</span>
            </button>

            {onHistoryClear && history.length > 0 && (
              <button
                type="button"
                className="lumina-btn-danger"
                onClick={() => {
                  if (window.confirm(t("Deseja realmente limpar todo o histórico?"))) {
                    onHistoryClear();
                  }
                }}
                title={t("Limpar todas as capturas do histórico")}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                </svg>
                <span>{t("Limpar Histórico")}</span>
              </button>
            )}

            <button
              type="button"
              className="lumina-modal-close-btn"
              onClick={onClose}
              aria-label={t("Fechar modal")}
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Toolbar: Search and Filter Tabs */}
        <div className="lumina-modal-toolbar">
          <div className="lumina-search-input-wrap">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
            <input
              type="text"
              className="lumina-search-input"
              placeholder={t("Buscar por nome ou data...")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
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

          <div className="lumina-filter-tabs">
            <button
              type="button"
              className={`lumina-filter-tab ${filterAction === "all" ? "lumina-filter-tab--active" : ""}`}
              onClick={() => setFilterAction("all")}
            >
              {t("Todos (")}{history.length})
            </button>
            <button
              type="button"
              className={`lumina-filter-tab ${filterAction === "saved" ? "lumina-filter-tab--active" : ""}`}
              onClick={() => setFilterAction("saved")}
            >
              {t("Salvos (")}{history.filter((h) => h.action === "saved").length})
            </button>
            <button
              type="button"
              className={`lumina-filter-tab ${filterAction === "copied" ? "lumina-filter-tab--active" : ""}`}
              onClick={() => setFilterAction("copied")}
            >
              {t("Copiados (")}{history.filter((h) => h.action === "copied").length})
            </button>
          </div>
        </div>

        {/* Grid content */}
        <div className="lumina-modal-body lumina-history-grid-container">
          {filteredHistory.length === 0 ? (
            <div className="lumina-modal-empty">
              <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
              <p>{t("Nenhuma captura encontrada")}</p>
              <span>{searchQuery ? t("Tente buscar com outros termos.") : t("As capturas salvas aparecerão aqui.")}</span>
            </div>
          ) : (
            <div className="lumina-full-history-grid">
              {filteredHistory.map((entry) => (
                <div className="lumina-grid-card" key={entry.id}>
                  <div
                    className="lumina-grid-thumb-wrap"
                    onClick={() => {
                      onHistoryEdit(entry);
                      onClose();
                    }}
                    title={t("Clique para abrir no editor")}
                  >
                    {entry.thumbnailDataUrl ? (
                      <img src={entry.thumbnailDataUrl} alt={entry.title} className="lumina-grid-thumb" />
                    ) : (
                      <div className="lumina-grid-placeholder">
                        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor">
                          <rect x="3" y="3" width="18" height="18" rx="2" />
                        </svg>
                      </div>
                    )}
                    <span className="lumina-grid-badge">{entry.action === "saved" ? t("Salvo") : t("Copiado")}</span>
                  </div>

                  <div className="lumina-grid-card-info">
                    <strong className="lumina-grid-card-title" title={entry.title}>
                      {entry.title}
                    </strong>
                    <div className="lumina-grid-card-meta">
                      <span>{entry.width} × {entry.height}</span>
                      <span>{entry.createdAt}</span>
                    </div>

                    <div className="lumina-grid-card-actions">
                      <button
                        type="button"
                        className="lumina-icon-btn-sm"
                        onClick={() => {
                          onHistoryEdit(entry);
                          onClose();
                        }}
                        title={t("Editar anotações")}
                      >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="lumina-icon-btn-sm"
                        onClick={() => onHistoryCopy(entry)}
                        title={t("Copiar imagem")}
                      >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="9" y="9" width="13" height="13" rx="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                      </button>

                      <button
                        type="button"
                        className="lumina-icon-btn-sm"
                        onClick={() => onHistoryReveal(entry)}
                        title={t("Revelar na pasta")}
                      >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                        </svg>
                      </button>

                      {onHistoryDelete && (
                        <button
                          type="button"
                          className="lumina-icon-btn-sm lumina-icon-btn-sm--danger"
                          onClick={() => onHistoryDelete(entry.id)}
                          title={t("Remover")}
                        >
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                          </svg>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
