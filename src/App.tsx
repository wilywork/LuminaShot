import { useEffect } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useLanguage } from "./i18n";
import { AppShell } from "./app/AppShell";
import { CaptureOverlayApp } from "./app/CaptureOverlayApp";
import { ClipboardOverlayApp } from "./app/ClipboardOverlayApp";
import { ScreenRecordingApp } from "./app/ScreenRecordingApp";
import { AppUpdateProvider } from "./features/studio/AppUpdateProvider";
import "./App.css";

function getMode() {
  if (typeof window === "undefined") {
    return "app";
  }

  const params = new URLSearchParams(window.location.search);
  if (params.get("overlay") === "1") return "overlay";
  if (params.get("clipboard") === "1") return "clipboard";
  if (params.get("recording") === "1") return "recording";
  return "app";
}

function App() {
  const mode = getMode();
  const { language } = useLanguage();
  useEffect(() => {
    if (mode === "app" && isTauri()) {
      void invoke("set_tray_language", { english: language === "en" }).catch(console.error);
    }
  }, [mode, language]);
  if (mode === "overlay") return <CaptureOverlayApp />;
  if (mode === "clipboard") return <ClipboardOverlayApp />;
  if (mode === "recording") return <ScreenRecordingApp />;
  return (
    <AppUpdateProvider>
      <AppShell />
    </AppUpdateProvider>
  );
}

export default App;
