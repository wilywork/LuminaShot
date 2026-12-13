import { execFileSync } from "node:child_process";
import { copyFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = join(projectRoot, "dist-landing");

execFileSync(process.execPath, ["run", "build", "--mode", "landing"], {
  cwd: projectRoot,
  stdio: "inherit",
});

const landing = join(output, "landing.html");
copyFileSync(landing, join(output, "index.html"));
copyFileSync(landing, join(output, "404.html"));
copyFileSync(join(projectRoot, "public", "luminashot-mark.svg"), join(output, "luminashot-mark.svg"));
writeFileSync(join(output, ".nojekyll"), "");
