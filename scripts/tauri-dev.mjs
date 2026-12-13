import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { runTauri, srcTauriDir } from "./run-tauri.mjs";

function pruneOldTargetDirs(baseTargetDir, keep = 1) {
  const entries = readdirSync(baseTargetDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("tauri-dev-run-"))
    .map((entry) => entry.name)
    .sort();

  const toDelete = entries.slice(0, Math.max(0, entries.length - keep));
  for (const name of toDelete) {
    rmSync(join(baseTargetDir, name), { recursive: true, force: true });
  }
}

export function runDev(extraArgs = []) {
  const isWindows = process.platform === "win32";
  const baseTargetDir = join(srcTauriDir, "target");

  if (isWindows) {
    try {
      pruneOldTargetDirs(baseTargetDir);
    } catch {
      // Ignore cleanup errors; they should not block local dev.
    }
  }

  const cargoTargetDir = isWindows
    ? `target/tauri-dev-run-${Date.now()}-${process.pid}`
    : "target/tauri-dev";

  const env = {
    CARGO_TARGET_DIR: cargoTargetDir,
  };
  if (process.platform === "linux" && !process.env.GDK_BACKEND) {
    env.GDK_BACKEND = "x11,wayland";
  }

  runTauri(["dev", ...extraArgs], {
    cwd: srcTauriDir,
    env,
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDev(process.argv.slice(2));
}
