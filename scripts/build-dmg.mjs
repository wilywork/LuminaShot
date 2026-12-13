import { runNodeScript, runTauri } from "./run-tauri.mjs";

function main() {
  if (process.platform !== "darwin") {
    console.warn(
      `[build-dmg] Aviso: A compilação do instalador .dmg requer o ambiente macOS. Plataforma atual: '${process.platform}'.`,
    );
  }

  console.log("[build-dmg] Preparando ambiente de build...");
  runNodeScript("scripts/tauri-prep.mjs");
  console.log("[build-dmg] Gerando instalador .dmg e .app...");
  const buildArgs = ["build", "--bundles", "dmg,app"];
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY && !process.env.TAURI_PRIVATE_KEY) {
    console.log(
      "[build-dmg] TAURI_SIGNING_PRIVATE_KEY nao detectada no ambiente local; desativando criacao de artefatos de updater para este build.",
    );
    buildArgs.push("-c", JSON.stringify({ bundle: { createUpdaterArtifacts: false } }));
  }
  runTauri(buildArgs);
  console.log(
    "[build-dmg] Concluído com sucesso! O instalador .dmg foi gerado em src-tauri/target/release/bundle/dmg/",
  );
}

main();
