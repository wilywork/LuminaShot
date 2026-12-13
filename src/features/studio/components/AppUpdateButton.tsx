import { t } from "../../../i18n";
import { useAppUpdate } from "../AppUpdateProvider";

export function AppUpdateButton() {
  const {
    updateStatus, availableVersion, updateError, showCheckResult, checkDisabled,
    handleCheckUpdate, handleApplyUpdate,
  } = useAppUpdate();
  const canUpdate = updateStatus === "available";
  const buttonLabels = {
    idle: t("Verificar atualizações"),
    checking: t("Verificando…"),
    "up-to-date": t("Verificar atualizações"),
    available: t("Atualizar e reiniciar"),
    installing: t("Instalando…"),
    installed: t("Reabra o aplicativo"),
    error: showCheckResult ? t("Tentar verificar de novo") : t("Verificar atualizações"),
  };
  const buttonDetails = {
    ...buttonLabels,
    available: t("Atualizar para v{0} e reiniciar", availableVersion),
    error: showCheckResult ? updateError ?? buttonLabels.error : buttonLabels.error,
  };

  return (
    <button
      type="button"
      className={`lumina-btn-${canUpdate ? "primary" : "secondary"} lumina-footer-update`}
      disabled={checkDisabled}
      title={buttonDetails[updateStatus]}
      onClick={canUpdate ? handleApplyUpdate : handleCheckUpdate}
    >
      {buttonLabels[updateStatus]}
    </button>
  );
}
