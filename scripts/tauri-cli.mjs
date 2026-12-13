import { runTauri } from "./run-tauri.mjs";
import { runDev } from "./tauri-dev.mjs";

const args = process.argv.slice(2);

if (args[0] === "dev") {
  runDev(args.slice(1));
} else {
  runTauri(args.length > 0 ? args : ["--help"]);
}
