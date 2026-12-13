import { existsSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { repoRoot, runNodeScript } from "./run-tauri.mjs";

runNodeScript("scripts/tauri-kill.mjs");

if (process.platform === "win32" && !process.argv.includes("--kill-only")) {
  const targetPath = join(realpathSync(repoRoot), "src-tauri", "target", "tauri-dev");
  if (existsSync(targetPath)) {
    if (realpathSync(targetPath) !== targetPath) {
      throw new Error(`[tauri-prep] Diretório de build redirecionado: ${targetPath}`);
    }
    rmSync(targetPath, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
}
