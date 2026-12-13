import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const srcTauriDir = join(repoRoot, "src-tauri");

export function resolveTauriCliScript() {
  try {
    return require.resolve("@tauri-apps/cli/tauri.js", { paths: [repoRoot] });
  } catch (error) {
    throw new Error(
      "[tauri] Nao encontrei @tauri-apps/cli. Rode `bun install` antes de chamar o Tauri.",
      { cause: error },
    );
  }
}

export function run(command, args = [], options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? repoRoot,
    env: {
      ...process.env,
      ...(options.env ?? {}),
    },
    stdio: options.stdio ?? "inherit",
    windowsHide: true,
  });

  if (result.error) {
    throw result.error;
  }

  if (typeof result.status === "number" && result.status !== 0) {
    process.exit(result.status);
  }

  if (result.signal) {
    console.error(`[tauri] Processo finalizado por sinal: ${result.signal}`);
    process.exit(1);
  }
}

export function runNodeScript(scriptPath, args = [], options = {}) {
  run(process.execPath, [join(repoRoot, scriptPath), ...args], options);
}

export function runTauri(args = [], options = {}) {
  run(process.execPath, [resolveTauriCliScript(), ...args], options);
}
