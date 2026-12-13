import { runNodeScript, runTauri } from "./run-tauri.mjs";

function main() {
  if (process.platform !== "win32") {
    console.warn(
      `[build-exe] Aviso: A compilação do instalador .exe (NSIS) requer o ambiente Windows. Plataforma atual: '${process.platform}'.`,
    );
  }

  console.log("[build-exe] Preparando ambiente de build...");
  runNodeScript("scripts/tauri-prep.mjs");
  console.log("[build-exe] Gerando instalador .exe (NSIS)...");
  const buildArgs = ["build", "--bundles", "nsis"];
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY && !process.env.TAURI_PRIVATE_KEY) {
    console.log("[build-exe] TAURI_SIGNING_PRIVATE_KEY nao detectada no ambiente local; desativando criacao de artefatos de updater para este build.");
    buildArgs.push("-c", JSON.stringify({ bundle: { createUpdaterArtifacts: false } }));
  }
  runTauri(buildArgs);
  console.log(
    "[build-exe] Concluído com sucesso! O instalador .exe foi gerado em src-tauri/target/release/bundle/nsis/",
  );
}

main();
