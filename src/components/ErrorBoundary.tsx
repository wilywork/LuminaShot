import { t } from "../i18n";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { logToTerminal } from "../lib/debugLog";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    logToTerminal("react-error-boundary", error.message, {
      stack: error.stack,
      componentStack: errorInfo.componentStack,
    });
  }

  handleReload = () => {
    window.location.reload();
  };

  handleResetAndReload = () => {
    try {
      window.localStorage.removeItem("luminashot:history");
      window.localStorage.removeItem("luminashot:settings");
    } catch {
      // ignore
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            height: "100vh",
            width: "100vw",
            backgroundColor: "#09111a",
            color: "#e2e8f0",
            fontFamily: "system-ui, -apple-system, sans-serif",
            padding: "24px",
            boxSizing: "border-box",
            textAlign: "center",
          }}
        >
          <div
            style={{
              maxWidth: "520px",
              padding: "32px",
              borderRadius: "12px",
              backgroundColor: "rgba(255, 255, 255, 0.05)",
              border: "1px solid rgba(255, 255, 255, 0.1)",
              backdropFilter: "blur(12px)",
            }}
          >
            <div
              style={{
                width: "48px",
                height: "48px",
                borderRadius: "50%",
                backgroundColor: "rgba(239, 68, 68, 0.15)",
                color: "#ef4444",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                margin: "0 auto 16px",
                fontSize: "24px",
              }}
            >
              ⚠️
            </div>
            <h2 style={{ margin: "0 0 12px", fontSize: "1.25rem", fontWeight: 600 }}>
              {t("Ocorreu um erro inesperado")}
            </h2>
            <p style={{ margin: "0 0 20px", color: "#94a3b8", fontSize: "0.875rem", lineHeight: 1.5 }}>
              {t("O LuminaShot detectou uma falha e evitou que o aplicativo fechasse inesperadamente.")}
            </p>
            {this.state.error?.message ? (
              <div
                style={{
                  background: "rgba(0, 0, 0, 0.4)",
                  padding: "12px",
                  borderRadius: "6px",
                  marginBottom: "20px",
                  color: "#f87171",
                  fontSize: "0.8rem",
                  textAlign: "left",
                  fontFamily: "monospace",
                  wordBreak: "break-all",
                  maxHeight: "120px",
                  overflowY: "auto",
                }}
              >
                {this.state.error.message}
              </div>
            ) : null}
            <div style={{ display: "flex", gap: "12px", justifyContent: "center" }}>
              <button
                onClick={this.handleReload}
                style={{
                  padding: "8px 16px",
                  borderRadius: "6px",
                  border: "none",
                  backgroundColor: "#3b82f6",
                  color: "#ffffff",
                  fontSize: "0.875rem",
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                {t("Recarregar interface")}
              </button>
              <button
                onClick={this.handleResetAndReload}
                style={{
                  padding: "8px 16px",
                  borderRadius: "6px",
                  border: "1px solid rgba(255, 255, 255, 0.2)",
                  backgroundColor: "transparent",
                  color: "#94a3b8",
                  fontSize: "0.875rem",
                  cursor: "pointer",
                }}
              >
                {t("Limpar cache e reiniciar")}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
