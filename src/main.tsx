import { invoke, isTauri } from "@tauri-apps/api/core";
import { initializeLanguage } from "./i18n";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { logToTerminal } from "./lib/debugLog";

if (typeof window !== "undefined") {
  window.addEventListener("error", (event) => {
    logToTerminal("window-uncaught-error", event.message, {
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      stack: event.error instanceof Error ? event.error.stack : undefined,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    logToTerminal(
      "window-unhandled-rejection",
      event.reason instanceof Error ? event.reason.message : String(event.reason),
      {
        stack: event.reason instanceof Error ? event.reason.stack : undefined,
      },
    );
  });
}

initializeLanguage(isTauri() ? () => invoke<string | null>("system_language") : undefined);

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
