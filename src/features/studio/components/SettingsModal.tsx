import { nativeMessage } from "../../../i18n/native";
import { t, setLanguage, useLanguage, type Preference } from "../../../i18n";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useAppUpdate } from "../AppUpdateProvider";
import { Bug, ChevronDown, FolderOpen, Globe, Heart, Star, X } from "lucide-react";
import packageJson from "../../../../package.json";
import { repositoryUrl, sponsorsUrl, websiteUrl } from "../../../lib/projectLinks";
import { DEFAULT_CLIPBOARD_CONFIG } from "../../../lib/clipboardHistory";
import { ClipboardPrivacyControls } from "./ClipboardPrivacyControls";
import { ShortcutSettings } from "./ShortcutSettings";
import type {
  EditorSettings,
  LinuxPortalIdentityStatus,
  LinuxShortcutDiagnostics,
  NativeMonitorInfo,
  NativeServiceStatus,
} from "../../../types/luminashot";

const settingsSections = [
  { id: "capture", label: "Captura" },
  { id: "shortcuts", label: "Atalhos" },
  { id: "clipboard", label: "Área de transferência" },
  { id: "system", label: "Sistema" },
] as const;

export type SettingsSection = (typeof settingsSections)[number]["id"];

const clipboardOptions = [
  { field: "autoPaste", label: "Colar automaticamente", description: "Cola o item selecionado no aplicativo em que você estava." },
  { field: "clearOnExit", label: "Limpar histórico ao sair", description: "Mantém apenas os itens fixados entre sessões." },
] as const;

interface SettingsModalProps {
  initialSection?: SettingsSection;
  isOpen: boolean;
  onClose: () => void;
  settings: EditorSettings;
  onUpdateSettings: (nextValues: Partial<EditorSettings>) => void;
  onResetSettings: () => void;
  onOpenCapturesFolder: () => void;
  serviceBusy: boolean;
  serviceStatus: NativeServiceStatus | null;
  onSetServiceModeEnabled: (enabled: boolean) => void;
  onSetLaunchAtLoginEnabled: (enabled: boolean) => void;
  onOpenDebugLogFolder: () => void;
  monitors: NativeMonitorInfo[];
  selectedMonitorId: number | null;
  onSelectedMonitorChange: (monitorId: number) => void;
  linuxPortalIdentityStatus: LinuxPortalIdentityStatus | null;
  linuxShortcutDiagnostics: LinuxShortcutDiagnostics | null;
}

export function SettingsModal({
  initialSection = "capture",
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
  onResetSettings,
  onOpenCapturesFolder,
  serviceBusy,
  serviceStatus,
  onSetServiceModeEnabled,
  onSetLaunchAtLoginEnabled,
  onOpenDebugLogFolder,
  monitors,
  selectedMonitorId,
  onSelectedMonitorChange,
  linuxPortalIdentityStatus,
  linuxShortcutDiagnostics,
}: SettingsModalProps) {
  const { preference } = useLanguage();
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const { updateStatus, availableVersion, updateError, checkDisabled, handleCheckUpdate, handleApplyUpdate } =
    useAppUpdate();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;

    dialog.showModal();
    return () => dialog.close();
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const hasLinuxDiagnostics =
    linuxShortcutDiagnostics?.sessionType === "x11" ||
    linuxShortcutDiagnostics?.sessionType === "wayland";

  const clipboard = settings.clipboard ?? DEFAULT_CLIPBOARD_CONFIG;
  const annotationColor = settings.color || "#7C3AED";

  function closeSettings() {
    dialogRef.current?.close();
    onClose();
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = settingsSections.findIndex(({ id }) => id === section);
    const tabCount = settingsSections.length;
    let nextIndex: number;

    switch (event.key) {
      case "ArrowLeft":
        nextIndex = (currentIndex + tabCount - 1) % tabCount;
        break;
      case "ArrowRight":
        nextIndex = (currentIndex + 1) % tabCount;
        break;
      case "Home":
        nextIndex = 0;
        break;
      case "End":
        nextIndex = tabCount - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    setSection(settingsSections[nextIndex].id);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  return (
    <dialog
      ref={dialogRef}
      className="lumina-modal lumina-settings-modal"
      aria-labelledby="settings-title"
      onCancel={(event) => {
        event.preventDefault();
        closeSettings();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) closeSettings();
      }}
    >
      <div className="lumina-modal-header">
        <h2 id="settings-title" className="lumina-modal-title">{t("Configurações")}</h2>
        <button
          type="button"
          className="lumina-modal-close-btn"
          onClick={closeSettings}
          aria-label={t("Fechar configurações")}
        >
          <X size={18} aria-hidden="true" />
        </button>
      </div>

      <div
        className="lumina-settings-nav"
        role="tablist"
        aria-label={t("Seções das configurações")}
        onKeyDown={handleTabKeyDown}
      >
        {settingsSections.map(({ id, label }) => (
          <button
            key={id}
            id={`settings-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={section === id}
            aria-controls={`settings-panel-${id}`}
            tabIndex={section === id ? 0 : -1}
            onClick={() => setSection(id)}
          >
            {t(label)}
          </button>
        ))}
      </div>

      {settingsSections.map(({ id }) => id !== section && (
        <div key={id} id={`settings-panel-${id}`} role="tabpanel" aria-labelledby={`settings-tab-${id}`} hidden />
      ))}
      <div
        key={section}
        id={`settings-panel-${section}`}
        className="lumina-modal-body lumina-settings-modal-body"
        role="tabpanel"
        aria-labelledby={`settings-tab-${section}`}
        tabIndex={0}
      >
        {section === "capture" && (
          <>
            <section className="lumina-settings-group" aria-labelledby="export-settings-title">
              <h3 id="export-settings-title" className="lumina-settings-group-title">{t("Arquivos")}</h3>
              <div className="lumina-settings-grid">
                <label className="lumina-field">
                  <span className="lumina-field-label">{t("Prefixo do arquivo")}</span>
                  <input
                    type="text"
                    className="lumina-text-input"
                    value={settings.fileNamePrefix}
                    onChange={(event) => onUpdateSettings({ fileNamePrefix: event.target.value })}
                    placeholder="luminashot"
                  />
                </label>

                <label className="lumina-field">
                  <span className="lumina-field-label">{t("Formato")}</span>
                  <span className="lumina-select-wrap">
                    <select
                      className="lumina-select"
                      value={settings.format || "png"}
                      onChange={(event) => onUpdateSettings({ format: event.target.value as EditorSettings["format"] })}
                    >
                      <option value="png">PNG</option>
                      <option value="jpeg">JPEG</option>
                      <option value="webp">WebP</option>
                    </select>
                    <ChevronDown className="lumina-select-arrow" size={14} aria-hidden="true" />
                  </span>
                </label>
              </div>

              <div className="lumina-field">
                <span className="lumina-field-label">{t("Pasta de destino")}</span>
                <button
                  type="button"
                  className="lumina-folder-field"
                  onClick={onOpenCapturesFolder}
                  title={t("Abrir pasta de capturas")}
                >
                  <FolderOpen size={16} aria-hidden="true" />
                  <span className="lumina-folder-path">{settings.saveDirectory && !["Imagens/LuminaShot", "Pictures/LuminaShot"].includes(settings.saveDirectory)
                    ? settings.saveDirectory : t("Imagens/LuminaShot")}</span>
                </button>
              </div>

              <label className="lumina-field">
                <span className="lumina-field-label">{t("Monitor padrão")}</span>
                <span className="lumina-select-wrap">
                  <select
                    className="lumina-select"
                    value={selectedMonitorId ?? ""}
                    disabled={monitors.length === 0}
                    onChange={(event) => onSelectedMonitorChange(Number(event.target.value))}
                  >
                    {monitors.length === 0 && <option value="">{t("Nenhum monitor disponível")}</option>}
                    {monitors.map((monitor, index) => (
                      <option key={monitor.id} value={monitor.id}>
                        {index + 1} · {monitor.friendlyName || "Monitor"} ({monitor.width} × {monitor.height})
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="lumina-select-arrow" size={14} aria-hidden="true" />
                </span>
              </label>
            </section>

            <section className="lumina-settings-group" aria-labelledby="annotation-settings-title">
              <h3 id="annotation-settings-title" className="lumina-settings-group-title">{t("Anotações")}</h3>
              <div className="lumina-settings-grid">
                <label className="lumina-field">
                  <span className="lumina-field-label">{t("Cor de destaque")}</span>
                  <span className="lumina-color-field">
                    <input
                      type="color"
                      value={annotationColor}
                      onChange={(event) => onUpdateSettings({ color: event.target.value })}
                    />
                    <span aria-hidden="true">{annotationColor.toUpperCase()}</span>
                  </span>
                </label>

                <div className="lumina-field">
                  <label className="lumina-field-label" htmlFor="settings-stroke-width">{t("Espessura padrão do traço")}</label>
                  <div className="lumina-range-slider-wrap">
                    <input
                      id="settings-stroke-width"
                      type="range"
                      className="lumina-range-slider"
                      min={2}
                      max={16}
                      step={1}
                      value={settings.strokeWidth}
                      onChange={(event) => onUpdateSettings({ strokeWidth: Number(event.target.value) })}
                    />
                    <span className="lumina-badge-metric">{settings.strokeWidth} px</span>
                  </div>
                </div>
              </div>
            </section>
          </>
        )}

        {section === "shortcuts" && (
          <ShortcutSettings settings={settings} onUpdateSettings={onUpdateSettings} />
        )}

        {section === "clipboard" && (
          <section className="lumina-settings-group" aria-label={t("Histórico da área de transferência")}>
            <div className="lumina-toggle-row">
              <div className="lumina-toggle-info">
                <strong id="settings-clipboard-enabled">{t("Ativar histórico")}</strong>
                <span>{t("Guarda textos e imagens que você copia.")}</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-labelledby="settings-clipboard-enabled"
                aria-checked={clipboard.enabled}
                className={`lumina-switch-btn ${clipboard.enabled ? "lumina-switch-btn--active" : ""}`}
                onClick={() => onUpdateSettings({
                  clipboard: { ...clipboard, enabled: !clipboard.enabled, paused: false },
                })}
              >
                <span className="lumina-switch-thumb" />
              </button>
            </div>

            {clipboard.enabled && clipboardOptions.map((option) => {
              const { field, label } = option;
              return (
                <div key={field} className="lumina-toggle-row">
                  <div className="lumina-toggle-info">
                    <strong id={`settings-clipboard-${field}`}>{t(label)}</strong>
                    <span>{t(option.description)}</span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-labelledby={`settings-clipboard-${field}`}
                    aria-checked={clipboard[field] ?? DEFAULT_CLIPBOARD_CONFIG[field]}
                    className={`lumina-switch-btn ${clipboard[field] ? "lumina-switch-btn--active" : ""}`}
                    onClick={() => onUpdateSettings({ clipboard: { ...clipboard, [field]: !clipboard[field] } })}
                  >
                    <span className="lumina-switch-thumb" />
                  </button>
                </div>
              );
            })}
            <ClipboardPrivacyControls config={clipboard} />
          </section>
        )}

        {section === "system" && (
          <>
            <div className="lumina-settings-group">
              <label className="lumina-field">
                <span className="lumina-field-label">{t("Idioma")}</span>
                <span className="lumina-select-wrap">
                  <select
                    className="lumina-select"
                    value={preference}
                    onChange={event => setLanguage(event.currentTarget.value as Preference)}
                  >
                    <option value="system">{t("Padrão do sistema")}</option>
                    <option value="pt-BR" lang="pt-BR">Português (Brasil)</option>
                    <option value="en" lang="en">English</option>
                  </select>
                  <ChevronDown className="lumina-select-arrow" size={14} aria-hidden="true" />
                </span>
              </label>
            </div>
            <div className="lumina-settings-group">
              <div className="lumina-toggle-row lumina-support">
                <div className="lumina-toggle-info">
                  <strong>{t("Apoiar o LuminaShot")}</strong>
                  <span>{t("Escolha qualquer valor para contribuir uma vez ou mensalmente.")}</span>
                </div>
                <a
                  className="lumina-btn-secondary"
                  href={sponsorsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Heart size={15} aria-hidden="true" />
                  GitHub Sponsors
                </a>
              </div>
            </div>
            <div className="lumina-settings-group">
              <h3 className="lumina-settings-group-title">{t("Inicialização")}</h3>

              <div className="lumina-toggle-row">
                <div className="lumina-toggle-info">
                  <strong>{t("Modo Serviço (Segundo plano)")}</strong>
                  <span>{t("Permite que o LuminaShot permaneça aberto na bandeja do sistema.")}</span>
                </div>
                <button
                  type="button"
                  className={`lumina-switch-btn ${settings.service.serviceModeEnabled ? "lumina-switch-btn--active" : ""}`}
                  disabled={serviceBusy}
                  onClick={() => onSetServiceModeEnabled(!settings.service.serviceModeEnabled)}
                >
                  <span className="lumina-switch-thumb" />
                </button>
              </div>

              <div className="lumina-toggle-row">
                <div className="lumina-toggle-info">
                  <strong>{t("Iniciar com o computador")}</strong>
                  <span>{t("Inicializa o LuminaShot automaticamente junto com o sistema operacional.")}</span>
                </div>
                <button
                  type="button"
                  className={`lumina-switch-btn ${settings.service.launchAtLoginEnabled ? "lumina-switch-btn--active" : ""}`}
                  disabled={serviceBusy}
                  onClick={() => onSetLaunchAtLoginEnabled(!settings.service.launchAtLoginEnabled)}
                >
                  <span className="lumina-switch-thumb" />
                </button>
              </div>

              {serviceStatus && (
                <div className="lumina-status-chip-box">
                  <span className="lumina-chip-os">{serviceStatus.os.toUpperCase()}</span>
                  <span>{nativeMessage(serviceStatus.detail)}</span>
                </div>
              )}
            </div>

            <div className="lumina-settings-group">
              <h3 className="lumina-settings-group-title">{t("Diagnóstico")}</h3>

              <div className="lumina-toggle-row">
                <div className="lumina-toggle-info">
                  <strong>{t("Modo Debug")}</strong>
                  <span>{t("Registra logs adicionais para diagnóstico em arquivo.")}</span>
                </div>
                <button
                  type="button"
                  className={`lumina-switch-btn ${settings.debug ? "lumina-switch-btn--active" : ""}`}
                  onClick={() => onUpdateSettings({ debug: !settings.debug })}
                >
                  <span className="lumina-switch-thumb" />
                </button>
              </div>

              {settings.debug && (
                <div className="lumina-debug-actions">
                  <button
                    type="button"
                    className="lumina-btn-secondary"
                    onClick={onOpenDebugLogFolder}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      width="15"
                      height="15"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.8"
                      aria-hidden="true"
                    >
                      <path d="M3 7.5h6l2 2H21v9.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M3 7.5V5a2 2 0 0 1 2-2h4l2 2h5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    {t("Abrir pasta de logs")}
                  </button>
                  <span>{t("Arquivo: luminashot-debug.log")}</span>
                </div>
              )}

              {hasLinuxDiagnostics && (
                <div className="lumina-linux-diag-box">
                  <strong>{t("Diagnóstico Linux (")}{linuxShortcutDiagnostics?.sessionType.toUpperCase()})</strong>
                  <p>Backend: {linuxShortcutDiagnostics?.selectedBackend}</p>
                  {!linuxPortalIdentityStatus?.metadataValid && (
                    <p className="lumina-diag-warn">{t("Identidade do app não registrada (.desktop).")}</p>
                  )}
                  {!linuxShortcutDiagnostics?.shortcutRegistered && (
                    <p className="lumina-diag-warn">{t("Atalho do sistema não registrado; ativo localmente.")}</p>
                  )}
                </div>
              )}
            </div>

            <div className="lumina-settings-group">
              <h3 className="lumina-settings-group-title">{t("Atualizações")}</h3>

              <div className="lumina-toggle-row">
                <div className="lumina-toggle-info">
                  <strong>{t("Verificação de Versão")}</strong>
                  <span>{t("Consulte e baixe atualizações do LuminaShot diretamente do GitHub.")}</span>
                </div>
                <button
                  type="button"
                  className="lumina-btn-secondary"
                  disabled={checkDisabled}
                  onClick={handleCheckUpdate}
                >
                  {updateStatus === "checking" ? t("Verificando...") : t("Verificar Atualizações")}
                </button>
              </div>

              {updateStatus === "up-to-date" && (
                <div className="lumina-status-chip-box">
                  <span className="lumina-chip-os">{t("ATUALIZADO")}</span>
                  <span>{t("Você já está utilizando a versão mais recente do LuminaShot.")}</span>
                </div>
              )}

              {updateStatus === "available" && (
                <div
                  className="lumina-status-chip-box"
                  style={{
                    borderColor: "rgba(124, 58, 237, 0.4)",
                    background: "rgba(124, 58, 237, 0.1)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      width: "100%",
                      gap: "12px",
                    }}
                  >
                    <div>
                      <strong style={{ color: "#A78BFA", display: "block" }}>
                        {t("Nova versão disponível! (v")}{availableVersion})
                      </strong>
                      <span style={{ fontSize: "12px", color: "#94A3B8" }}>
                        {t("Clique para baixar e atualizar automaticamente.")}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="lumina-btn-primary"
                      style={{ padding: "6px 14px", fontSize: "12px", whiteSpace: "nowrap" }}
                      onClick={handleApplyUpdate}
                    >
                      {t("Baixar e Reiniciar")}
                    </button>
                  </div>
                </div>
              )}

              {updateStatus === "installing" && (
                <div className="lumina-status-chip-box" role="status">
                  <span className="lumina-chip-os">{t("ATUALIZANDO")}</span>
                  <span>{t("Baixando, verificando e instalando a atualização.")}</span>
                </div>
              )}

              {updateStatus === "installed" && (
                <div className="lumina-status-chip-box" role="status">
                  <span className="lumina-chip-os">{t("INSTALADO")}</span>
                  <span>{t("Se o LuminaShot continuar aberto, feche e abra o aplicativo para usar a nova versão.")}</span>
                </div>
              )}

              {updateStatus === "error" && (
                <div
                  className="lumina-status-chip-box"
                  style={{
                    borderColor: "rgba(239, 68, 68, 0.4)",
                    background: "rgba(239, 68, 68, 0.08)",
                  }}
                >
                  <span className="lumina-chip-os" style={{ color: "#F87171" }}>
                    INFO
                  </span>
                  <span style={{ fontSize: "12px", color: "#FCA5A5" }}>
                    {updateError || t("Não foi possível verificar no momento.")}
                  </span>
                </div>
              )}
            </div>
            <section className="lumina-settings-group lumina-about">
              <h3 className="lumina-settings-group-title">
                {t("Sobre o LuminaShot")} · v{packageJson.version}
              </h3>
              <a href={`${repositoryUrl}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer">
                {t("Licença de uso não comercial")} · © 2026 WilyWork
              </a>
              <div className="lumina-about-links">
                <a className="lumina-btn-secondary" href={repositoryUrl} target="_blank" rel="noopener noreferrer">
                  <Star size={15} aria-hidden="true" /> {t("Dar uma estrela no GitHub")}
                </a>
                <a className="lumina-btn-secondary" href={`${repositoryUrl}/issues/new`} target="_blank" rel="noopener noreferrer">
                  <Bug size={15} aria-hidden="true" /> {t("Reportar um problema")}
                </a>
                <a className="lumina-btn-secondary" href={websiteUrl} target="_blank" rel="noopener noreferrer">
                  <Globe size={15} aria-hidden="true" /> {t("Site oficial")}
                </a>
              </div>
            </section>
          </>
        )}
      </div>

      <div className="lumina-modal-footer">
        <button
          type="button"
          className="lumina-btn-secondary"
          onClick={() => { setLanguage("system"); onResetSettings(); }}
        >
          {t("Restaurar padrões")}
        </button>
        <button
          type="button"
          className="lumina-btn-primary"
          onClick={closeSettings}
        >
          {t("Concluir")}
        </button>
      </div>
    </dialog>
  );
}
