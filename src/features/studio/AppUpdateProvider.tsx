import { nativeMessage } from "../../i18n/native";
import { t } from "../../i18n";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { invoke, isTauri, Resource } from "@tauri-apps/api/core";
import { check, type Update } from "@tauri-apps/plugin-updater";

type UpdateStatus = "idle" | "checking" | "up-to-date" | "available" | "installing" | "installed" | "error";

const UpdateContext = createContext<{
  updateStatus: UpdateStatus;
  availableVersion: string | null;
  updateError: string | null;
  showCheckResult: boolean;
  checkDisabled: boolean;
  handleCheckUpdate: () => Promise<void>;
  handleApplyUpdate: () => Promise<void>;
} | null>(null);

export function AppUpdateProvider({ children }: { children: ReactNode }) {
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>("idle");
  const [availableVersion, setAvailableVersion] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [showCheckResult, setShowCheckResult] = useState(false);
  const pendingUpdate = useRef<Update | null>(null);
  const busy = useRef(false);
  const mounted = useRef(false);

  const handleCheckUpdate = async (manual = true) => {
    if (busy.current || updateStatus === "installed") {
      return;
    }

    busy.current = true;
    setShowCheckResult(manual);
    setUpdateStatus("checking");
    setUpdateError(null);
    try {
      const previous = pendingUpdate.current;
      pendingUpdate.current = null;
      await previous?.close().catch(() => {});
      const update = await check({ timeout: 15_000 });
      if (!mounted.current) {
        await update?.close().catch(() => {});
        return;
      }
      pendingUpdate.current = update;
      setAvailableVersion(update?.version ?? null);
      setUpdateStatus(update ? "available" : "up-to-date");
    } catch (error) {
      console.warn("[updater] Erro ao verificar atualização:", error);
      setUpdateError(t("Não foi possível consultar as atualizações disponíveis para esta instalação."));
      setUpdateStatus("error");
    } finally {
      busy.current = false;
    }
  };

  const handleApplyUpdate = async () => {
    const update = pendingUpdate.current;
    if (!update || busy.current) {
      return;
    }

    pendingUpdate.current = null;
    busy.current = true;
    setShowCheckResult(true);
    setUpdateStatus("installing");
    setUpdateError(null);
    let debPackage: Resource | undefined;
    try {
      const packageRid = await invoke<number | null>("download_deb_update", { updateRid: update.rid });
      if (packageRid === null) {
        await update.download(undefined, { timeout: 180_000 });
      } else {
        debPackage = new Resource(packageRid);
      }

      let hasSessionOnlyItems: boolean;
      try {
        hasSessionOnlyItems = await invoke<boolean>("save_clipboard_history_before_update");
      } catch (error) {
        setUpdateError(t("A instalação foi interrompida para proteger o histórico do clipboard. {0}", nativeMessage(String(error))));
        setUpdateStatus("error");
        return;
      }

      if (hasSessionOnlyItems && !window.confirm(
        t("As suas configurações mantêm parte do histórico do clipboard só nesta sessão. Essas cópias serão removidas ao reiniciar. Continuar com a atualização?"),
      )) {
        setAvailableVersion(null);
        setUpdateStatus("idle");
        return;
      }

      if (debPackage) {
        try {
          await invoke("install_deb_update", { packageRid: debPackage.rid });
        } catch (error) {
          console.warn("[updater] Erro ao instalar o pacote Debian:", error);
          setUpdateError(nativeMessage(String(error)));
          setUpdateStatus("error");
          return;
        }
      } else {
        await update.install();
      }
      setUpdateStatus("installed");
      await invoke("restart_after_update").catch((error) => {
        console.warn("[updater] Erro ao reiniciar após atualização:", error);
      });
    } catch (error) {
      console.error("[updater] Erro ao aplicar atualização:", error);
      setUpdateError(t("Não foi possível baixar, verificar ou instalar a atualização. Verifique novamente para tentar de novo."));
      setUpdateStatus("error");
    } finally {
      await debPackage?.close().catch(() => {});
      await update.close().catch(() => {});
      busy.current = false;
    }
  };

  useEffect(() => {
    mounted.current = true;
    const timer = isTauri() ? window.setTimeout(() => void handleCheckUpdate(false), 0) : undefined;
    return () => {
      window.clearTimeout(timer);
      mounted.current = false;
      void pendingUpdate.current?.close().catch(() => {});
      pendingUpdate.current = null;
    };
  }, []);

  return (
    <UpdateContext.Provider
      value={{
        updateStatus,
        availableVersion,
        updateError,
        showCheckResult,
        checkDisabled: updateStatus === "checking" || updateStatus === "installing" || updateStatus === "installed",
        handleCheckUpdate: () => handleCheckUpdate(),
        handleApplyUpdate,
      }}
    >
      {children}
    </UpdateContext.Provider>
  );
}

export function useAppUpdate() {
  const updater = useContext(UpdateContext);
  if (!updater) throw new Error("useAppUpdate requer AppUpdateProvider");
  return updater;
}
