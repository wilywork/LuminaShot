import { t } from "../../../i18n";
import { useState, useRef, useEffect } from "react";
import type { HistoryEntry } from "../../../types/luminashot";

interface RecentHistoryListProps {
  history: HistoryEntry[];
  onHistoryCopy: (entry: HistoryEntry) => void;
  onHistoryReveal: (entry: HistoryEntry) => void;
  onHistoryEdit: (entry: HistoryEntry) => void;
  onHistoryDelete?: (id: string) => void;
  onOpenFullHistory: () => void;
}

export function RecentHistoryList({
  history,
  onHistoryCopy,
  onHistoryReveal,
  onHistoryEdit,
  onHistoryDelete,
  onOpenFullHistory,
}: RecentHistoryListProps) {
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setActiveMenuId(null);
      }
    }
    if (activeMenuId) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [activeMenuId]);

  // Display top 5 items in recent list
  const recentItems = history.slice(0, 5);

  return (
    <aside className="lumina-history-section">
      <div className="lumina-history-header">
        <h3 className="lumina-history-title">{t("Histórico recente")}</h3>
        <button
          type="button"
          className="lumina-history-view-all-btn"
          aria-label={t("Ver todo o histórico")}
          onClick={onOpenFullHistory}
        >
          <span>{t("Ver tudo")}</span>
          <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M4.5 2.5l3.5 3.5-3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      <div className="lumina-history-list">
        {recentItems.length === 0 ? (
          <div className="lumina-history-empty">
            <div className="lumina-empty-icon">
              <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.5">
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <polyline points="21 15 16 10 5 21" />
              </svg>
            </div>
            <p className="lumina-empty-text">{t("Nenhuma captura recente")}</p>
            <span className="lumina-empty-subtext">{t("Suas capturas salvas aparecerão aqui")}</span>
          </div>
        ) : (
          recentItems.map((entry) => (
            <article className="lumina-history-card" key={entry.id}>
              <div
                className="lumina-history-thumb-wrap"
                onClick={() => onHistoryEdit(entry)}
                title={t("Clique para editar")}
              >
                {entry.thumbnailDataUrl ? (
                  <img
                    src={entry.thumbnailDataUrl}
                    alt={entry.title}
                    className="lumina-history-thumb"
                  />
                ) : (
                  <div className="lumina-history-thumb-placeholder">
                    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor">
                      <rect x="3" y="3" width="18" height="18" rx="2" />
                    </svg>
                  </div>
                )}
              </div>

              <div className="lumina-history-details">
                <strong className="lumina-history-filename" title={entry.title}>
                  {entry.title}
                </strong>
                <span className="lumina-history-dimensions">
                  {entry.width} × {entry.height}
                </span>
                <span className="lumina-history-time">
                  {entry.createdAt}
                </span>
              </div>

              <div className="lumina-history-actions">
                {/* Reveal in folder / open */}
                <button
                  type="button"
                  className="lumina-history-action-btn"
                  onClick={() => onHistoryReveal(entry)}
                  title={t("Abrir pasta do arquivo")}
                  aria-label={t("Abrir pasta")}
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                    <polyline points="15 3 21 3 21 9" />
                    <line x1="10" y1="14" x2="21" y2="3" />
                  </svg>
                </button>

                {/* Copy to clipboard */}
                <button
                  type="button"
                  className="lumina-history-action-btn"
                  onClick={() => onHistoryCopy(entry)}
                  title={t("Copiar imagem")}
                  aria-label={t("Copiar")}
                >
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <rect x="9" y="9" width="13" height="13" rx="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                  </svg>
                </button>

                {/* More options menu */}
                <div className="lumina-menu-wrapper" ref={activeMenuId === entry.id ? menuRef : null}>
                  <button
                    type="button"
                    className="lumina-history-action-btn"
                    onClick={() => setActiveMenuId(activeMenuId === entry.id ? null : entry.id)}
                    title={t("Mais opções")}
                    aria-label={t("Mais opções")}
                  >
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
                      <circle cx="5" cy="12" r="2" />
                      <circle cx="12" cy="12" r="2" />
                      <circle cx="19" cy="12" r="2" />
                    </svg>
                  </button>

                  {activeMenuId === entry.id && (
                    <div className="lumina-context-menu">
                      <button
                        type="button"
                        className="lumina-context-item"
                        onClick={() => {
                          onHistoryEdit(entry);
                          setActiveMenuId(null);
                        }}
                      >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <path d="M12 20h9" />
                          <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
                        </svg>
                        <span>{t("Editar anotações")}</span>
                      </button>

                      <button
                        type="button"
                        className="lumina-context-item"
                        onClick={() => {
                          onHistoryReveal(entry);
                          setActiveMenuId(null);
                        }}
                      >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                        </svg>
                        <span>{t("Mostrar na pasta")}</span>
                      </button>

                      <button
                        type="button"
                        className="lumina-context-item"
                        onClick={() => {
                          onHistoryCopy(entry);
                          setActiveMenuId(null);
                        }}
                      >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8">
                          <rect x="9" y="9" width="13" height="13" rx="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        <span>{t("Copiar imagem")}</span>
                      </button>

                      {onHistoryDelete && (
                        <button
                          type="button"
                          className="lumina-context-item lumina-context-item--danger"
                          onClick={() => {
                            onHistoryDelete(entry.id);
                            setActiveMenuId(null);
                          }}
                        >
                          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8">
                            <polyline points="3 6 5 6 21 6" />
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                          </svg>
                          <span>{t("Remover do histórico")}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </article>
          ))
        )}
      </div>
    </aside>
  );
}
