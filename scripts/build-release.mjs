import { runNodeScript, runTauri } from "./run-tauri.mjs";

function main() {
  const updaterConfigArg =
    !process.env.TAURI_SIGNING_PRIVATE_KEY && !process.env.TAURI_PRIVATE_KEY
      ? ["-c", JSON.stringify({ bundle: { createUpdaterArtifacts: false } })]
      : [];

  if (process.platform === "linux") {
    runNodeScript("scripts/tauri-prep.mjs");
    runTauri(["build", "--bundles", "deb", ...updaterConfigArg]);
    return;
  }

  if (process.platform === "win32") {
    runNodeScript("scripts/tauri-prep.mjs");
    runTauri(["build", "--bundles", "nsis", ...updaterConfigArg]);
    return;
  }

  if (process.platform === "darwin") {
    runNodeScript("scripts/tauri-prep.mjs");
    runTauri(["build", "--bundles", "dmg,app", ...updaterConfigArg]);
    return;
  }

  console.error(
    `[build-release] Plataforma '${process.platform}' nao suportada. Use Linux (gera .deb), Windows (gera .exe via NSIS) ou macOS (gera .dmg).`,
  );
  process.exit(1);
}

main();
