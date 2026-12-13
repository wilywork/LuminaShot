import { t } from "../../../i18n";
import type { EditorSettings } from "../../../types/luminashot";

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: EditorSettings;
}

export function ShortcutsModal({ isOpen, onClose, settings }: ShortcutsModalProps) {
  if (!isOpen) {
    return null;
  }

  const captureShortcuts = [
    {
      description: t("Capturar Região Selecionável"),
      keys: (settings.shortcuts.captureRegion || "PrintScreen").split(" + "),
    },
    {
      description: t("Capturar Tela Inteira"),
      keys: (settings.shortcuts.captureFullscreen || "Ctrl+Shift+S").split("+").map((key) => key.trim()),
    },
    {
      description: t("Capturar Monitor Específico"),
      keys: (settings.shortcuts.captureMonitor || "Ctrl + Shift + M").split(" + "),
    },
    {
      description: t("Histórico da Área de Transferência"),
      keys: settings.shortcuts.clipboardHistory
        ? settings.shortcuts.clipboardHistory
            .split("+")
            .map((k) => k.trim())
            .filter(Boolean)
        : [],
    },
  ];

  const editorShortcuts = [
    { description: t("Ferramenta Retângulo"), keys: ["R"] },
    { description: t("Ferramenta Flecha / Seta"), keys: ["A"] },
    { description: t("Ferramenta Linha"), keys: ["L"] },
    { description: t("Ferramenta Círculo"), keys: ["C"] },
    { description: t("Ferramenta Lápis Livre"), keys: ["P"] },
    { description: t("Ferramenta Marca-Texto"), keys: ["H"] },
    { description: t("Inserir Caixa de Texto"), keys: ["T"] },
    { description: t("Desfoque / Blur"), keys: ["B"] },
    { description: t("Numeração Sequencial"), keys: ["N"] },
    { description: t("Desfazer Anotação"), keys: ["Ctrl", "Z"] },
    { description: t("Refazer Anotação"), keys: ["Ctrl", "Y"] },
    { description: t("Copiar Imagem Renderizada"), keys: ["Ctrl", "C"] },
    { description: t("Salvar Imagem em Disco"), keys: ["Ctrl", "S"] },
    { description: t("Cancelar / Fechar Editor"), keys: ["Esc"] },
  ];

  return (
    <div className="lumina-modal-overlay" onClick={onClose}>
      <div className="lumina-modal lumina-shortcuts-modal" onClick={(e) => e.stopPropagation()}>
        <div className="lumina-modal-header">
          <div className="lumina-modal-title-group">
            <h2 className="lumina-modal-title">{t("Atalhos de Teclado")}</h2>
            <span className="lumina-modal-subtitle">{t("Guia de referência rápida para maior produtividade")}</span>
          </div>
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

        <div className="lumina-modal-body">
          <div className="lumina-shortcuts-section">
            <h4 className="lumina-shortcuts-section-title">{t("Disparo de Captura")}</h4>
            <div className="lumina-shortcuts-table">
              {captureShortcuts.map((sc, idx) => (
                <div className="lumina-shortcut-row" key={idx}>
                  <span className="lumina-shortcut-desc">{sc.description}</span>
                  <div className="lumina-kbd-group">
                    {sc.keys.map((k, kIdx) => (
                      <span key={kIdx} className="lumina-kbd-item">
                        <kbd className="lumina-kbd">{k}</kbd>
                        {kIdx < sc.keys.length - 1 && <span className="lumina-kbd-plus">+</span>}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="lumina-shortcuts-section">
            <h4 className="lumina-shortcuts-section-title">{t("Anotações e Edição")}</h4>
            <div className="lumina-shortcuts-grid-2">
              {editorShortcuts.map((sc, idx) => (
                <div className="lumina-shortcut-row" key={idx}>
                  <span className="lumina-shortcut-desc">{sc.description}</span>
                  <div className="lumina-kbd-group">
                    {sc.keys.map((k, kIdx) => (
                      <span key={kIdx} className="lumina-kbd-item">
                        <kbd className="lumina-kbd">{k}</kbd>
                        {kIdx < sc.keys.length - 1 && <span className="lumina-kbd-plus">+</span>}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
