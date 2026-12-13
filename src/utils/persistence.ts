import { useEffect, useState } from "react";
import { logToTerminal } from "../lib/debugLog";

export function usePersistedState<T>(key: string, fallback: T, migrate?: (value: T) => T) {
  const [value, setValue] = useState<T>(() => {
    if (typeof window === "undefined") {
      return fallback;
    }

    try {
      const rawValue = window.localStorage.getItem(key);

      if (!rawValue) {
        return fallback;
      }

      const parsed = JSON.parse(rawValue);

      // Data sanitization/migration for history: strip any heavy dataUrl fields
      // to immediately release memory and avoid exceeding the localStorage quota.
      if (key === "luminashot:history" && Array.isArray(parsed)) {
        return parsed.map((item: unknown) => {
          if (item && typeof item === "object" && "dataUrl" in item) {
            const { dataUrl: _ignored, ...sanitized } = item as Record<string, unknown>;
            return sanitized;
          }
          return item;
        }) as T;
      }

      return migrate ? migrate(parsed as T) : (parsed as T);
    } catch (err) {
      logToTerminal("persistence", `Failed to read ${key} from localStorage`, {
        error: err instanceof Error ? err.message : String(err),
      });
      return fallback;
    }
  });

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      logToTerminal("persistence", `Failed to save ${key} to localStorage`, {
        error: error instanceof Error ? error.message : String(error),
      });

      // Emergency fallback if quota is exceeded: trim history items
      if (key === "luminashot:history" && Array.isArray(value)) {
        try {
          const trimmed = value.slice(0, 10).map((item: unknown) => {
            if (item && typeof item === "object") {
              const { dataUrl: _ignored, ...rest } = item as Record<string, unknown>;
              return rest;
            }
            return item;
          });
          window.localStorage.setItem(key, JSON.stringify(trimmed));
        } catch {
          // Never allow storage failure to crash the React application
        }
      }
    }
  }, [key, value]);

  return [value, setValue] as const;
}
