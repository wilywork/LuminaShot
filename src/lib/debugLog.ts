import { invoke } from "@tauri-apps/api/core";

let debugEnabled = true;

export function setDebugEnabled(enabled: boolean) {
  debugEnabled = enabled;
}

export function isDebugEnabled() {
  if (typeof window !== "undefined") {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("debug") === "0") {
        return false;
      }
      if (params.get("debug") === "1") {
        return true;
      }
      const stored = localStorage.getItem("luminashot-settings-v1");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (typeof parsed.debug === "boolean") {
          return parsed.debug;
        }
      }
    } catch {
      // ignore
    }
  }

  return debugEnabled;
}

function hasTauriRuntime() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function logReplacer(_key: string, value: unknown) {
  if (typeof value === "string") {
    if (value.startsWith("data:image/") && value.length > 80) {
      return `${value.slice(0, 30)}... [${value.length} chars]`;
    }
    if (value.length > 500) {
      return `${value.slice(0, 200)}... [${value.length} chars]`;
    }
  }

  if (Array.isArray(value)) {
    if (value.length > 32) {
      if (typeof value[0] === "number") {
        return `[Array of ${value.length} numbers / bytes]`;
      }
      return `[Array with ${value.length} items]`;
    }
  }

  return value;
}

function stringifyContext(context?: unknown) {
  if (typeof context === "undefined") {
    return "";
  }

  try {
    const json = JSON.stringify(context, logReplacer);
    if (json.length > 2000) {
      return ` ${json.slice(0, 2000)}... [truncated ${json.length} chars]`;
    }
    return ` ${json}`;
  } catch {
    return " [unserializable-context]";
  }
}

export function logToTerminal(source: string, message: string, context?: unknown) {
  if (!isDebugEnabled()) {
    return;
  }

  const line = `${message}${stringifyContext(context)}`;

  if (!hasTauriRuntime()) {
    console.debug(`[LuminaShot][${source}] ${line}`);
    return;
  }

  void invoke("debug_log", {
    source,
    message: line,
  }).catch(() => {
    console.debug(`[LuminaShot][${source}] ${line}`);
  });
}
