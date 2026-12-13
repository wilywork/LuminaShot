import { nativeMessage } from "../../../i18n/native";
import { t } from "../../../i18n";
import { useEffect, useState } from "react";
import {
  clearClipboardHistory,
  getClipboardStorageStatus,
  onClipboardHistoryUpdated,
  setClipboardHistoryConfig,
  type ClipboardStorageStatus,
} from "../../../lib/clipboardHistory";
import type { ClipboardHistoryConfig } from "../../../types/luminashot";

export function ClipboardPrivacyControls({ config }: { config: ClipboardHistoryConfig }) {
  const [status, setStatus] = useState<ClipboardStorageStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const encryptionDescription = config.enabled
    ? t("Protegido pelas credenciais do sistema. Desative para guardar só durante a sessão.")
    : t("As cópias serão criptografadas quando você ativar Registrar histórico.");

  useEffect(() => {
    let disposed = false;
    const refresh = () => {
      void getClipboardStorageStatus().then((next) => {
        if (!disposed) setStatus(next);
      }).catch(() => {
        if (!disposed) setStatus({ persistentAvailable: false, warning: t("Armazenamento indisponível.") });
      });
    };
    refresh();
    const listener = onClipboardHistoryUpdated(refresh);
    return () => {
      disposed = true;
      void listener.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, []);

  async function changePersistence(persistHistory: boolean) {
    setBusy(true);
    setMessage("");
    try {
      await setClipboardHistoryConfig({ ...config, persistHistory });
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    if (!window.confirm(t("Apagar o histórico do LuminaShot, inclusive itens fixados e arquivos antigos?"))) return;
    setBusy(true);
    setMessage("");
    try {
      await clearClipboardHistory(false);
      setMessage(t("Histórico do LuminaShot apagado."));
    } catch (error) {
      setMessage(String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lumina-clipboard-privacy">
      <div className="lumina-toggle-row">
        <div className="lumina-toggle-info">
          <strong>{t("Guardar histórico criptografado")}</strong>
          <span>
            {config.persistHistory && status?.persistentAvailable
              ? encryptionDescription
              : status?.persistentAvailable
                ? t("Ative o cofre para manter as cópias entre sessões.")
                : t("As novas cópias ficam na memória durante a sessão.")}
          </span>
        </div>
        <button
          type="button"
          className={`lumina-switch-btn ${config.persistHistory ? "lumina-switch-btn--active" : ""}`}
          role="switch"
          aria-label={t("Guardar histórico criptografado")}
          aria-checked={!!config.persistHistory}
          disabled={busy || !status?.persistentAvailable}
          onClick={() => void changePersistence(!config.persistHistory)}
        >
          <span className="lumina-switch-thumb" />
        </button>
      </div>
      {status?.warning && <p role="alert">{nativeMessage(status.warning)}</p>}
      {message && <p role="status">{nativeMessage(message)}</p>}
      <button type="button" className="lumina-btn-danger" disabled={busy} onClick={() => void clearAll()}>
        {t("Apagar histórico e itens fixados")}
      </button>
    </div>
  );
}
