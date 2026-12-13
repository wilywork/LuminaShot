import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { repoRoot } from "./run-tauri.mjs";

function listWindowsProcesses() {
  const result = spawnSync("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `[Console]::OutputEncoding = [Text.Encoding]::UTF8
    $apps = @(Get-Process -Name luminashot -ErrorAction SilentlyContinue |
      Select-Object Id, Path)
    ConvertTo-Json -InputObject $apps -Compress`,
  ], { encoding: "utf8", windowsHide: true });

  if (result.status !== 0) {
    throw result.error ?? new Error(result.stderr.trim());
  }

  return JSON.parse(result.stdout).map(({ Id, Path }) => ({
    pid: Id,
    executable: Path,
  }));
}

function listUnixProcesses() {
  const result = spawnSync("pgrep", ["-ix", "luminashot"], { encoding: "utf8" });
  if (result.status === 1) {
    return [];
  }
  if (result.status !== 0) {
    throw result.error ?? new Error(result.stderr.trim());
  }

  return result.stdout.trim().split(/\s+/).map((value) => {
    const pid = Number(value);
    if (process.platform === "linux") {
      return { pid, executable: `/proc/${pid}/exe` };
    }

    const command = spawnSync("ps", ["-ww", "-p", value, "-o", "comm="], {
      encoding: "utf8",
    });
    return { pid, executable: command.stdout?.trim() };
  });
}

const targetDir = join(realpathSync(repoRoot), "src-tauri", "target");
const windows = process.platform === "win32";
const appName = windows ? "luminashot.exe" : "luminashot";
const processes = windows ? listWindowsProcesses() : listUnixProcesses();

for (const { pid, executable } of processes) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || !executable || !isAbsolute(executable)) {
    continue;
  }

  let executablePath;
  try {
    executablePath = realpathSync(executable);
  } catch {
    continue;
  }

  const pathInTarget = relative(targetDir, executablePath);
  if (
    !pathInTarget ||
    pathInTarget === ".." ||
    pathInTarget.startsWith(`..${sep}`) ||
    isAbsolute(pathInTarget) ||
    basename(executablePath).toLowerCase() !== appName
  ) {
    continue;
  }

  try {
    process.kill(pid, "SIGTERM");
  } catch (error) {
    if (error.code !== "ESRCH") {
      throw error;
    }
  }
}
