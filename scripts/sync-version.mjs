import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const [rawVersion, option, ...extraArgs] = process.argv.slice(2);
if (!rawVersion || (option && option !== "--check") || extraArgs.length) {
  console.error("Uso: bun ./scripts/sync-version.mjs <versao> [--check]");
  process.exit(1);
}

const version = rawVersion.startsWith("v") ? rawVersion.slice(1) : rawVersion;
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const match = semver.exec(version);
const prerelease = match?.[4]?.split(".") ?? [];

if (match?.[0] !== version || prerelease.some((part) => /^0\d+$/.test(part))) {
  console.error("Versao invalida. Esperado formato semver, ex: 1.0.0");
  process.exit(1);
}

const pkgPath = join(repoRoot, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf-8"));
const tauriConfPath = join(repoRoot, "src-tauri", "tauri.conf.json");
const tauriConf = JSON.parse(readFileSync(tauriConfPath, "utf-8"));
const cargoPath = join(repoRoot, "src-tauri", "Cargo.toml");
const cargoContent = readFileSync(cargoPath, "utf-8");
const cargoPackage = cargoContent.split(/(?=^\[)/m).find((section) => section.startsWith("[package]"));
const cargoVersionLine = /^([ \t]*version[ \t]*=[ \t]*")([^"]+)"/m;
const cargoVersion = cargoPackage?.match(cargoVersionLine)?.[2];

if (!cargoVersion) {
  console.error("Versao ausente em [package] no src-tauri/Cargo.toml.");
  process.exit(1);
}

if (option === "--check") {
  const cargoNameLine = /^[ \t]*name[ \t]*=[ \t]*"([^"]+)"/m;
  const cargoName = cargoPackage.match(cargoNameLine)?.[1];
  const lockContent = readFileSync(join(repoRoot, "src-tauri", "Cargo.lock"), "utf-8");
  const lockPackages = lockContent.split(/^\[\[package\]\]\r?$/m).slice(1);
  const lockPackage = lockPackages.find((section) => (
    cargoName && section.match(cargoNameLine)?.[1] === cargoName && !/^source[ \t]*=/m.test(section)
  ));
  const versions = {
    "package.json": pkg.version,
    "src-tauri/tauri.conf.json": tauriConf.version,
    "src-tauri/Cargo.toml": cargoVersion,
    "src-tauri/Cargo.lock": lockPackage?.match(cargoVersionLine)?.[2],
  };
  const mismatches = Object.entries(versions).filter(([, actual]) => actual !== version);
  if (mismatches.length) {
    for (const [file, actual] of mismatches) {
      console.error(`[sync-version] ${file}: esperada ${version}, encontrada ${actual ?? "versao ausente"}.`);
    }
    process.exit(1);
  }
  console.log(`[sync-version] Manifestos e Cargo.lock conferem com ${version}.`);
  process.exit(0);
}

pkg.version = version;
tauriConf.version = version;
writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n", "utf-8");
writeFileSync(tauriConfPath, JSON.stringify(tauriConf, null, 2) + "\n", "utf-8");
const updatedPackage = cargoPackage.replace(cargoVersionLine, (_line, prefix) => `${prefix}${version}"`);
writeFileSync(cargoPath, cargoContent.replace(cargoPackage, () => updatedPackage), "utf-8");

console.log(`[sync-version] Sucesso! Versao sincronizada: ${version}`);
