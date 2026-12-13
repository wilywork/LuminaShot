import { invoke } from "@tauri-apps/api/core";
import {
  fallbackBootstrapSnapshot,
  fallbackCommandCatalog,
} from "../features/bootstrap/fallback-data";
import type { BootstrapSnapshot, NativeCommandSpec, WorkspaceData } from "../types/bootstrap";

export function createFallbackWorkspace(): WorkspaceData {
  return {
    snapshot: fallbackBootstrapSnapshot,
    commands: fallbackCommandCatalog,
    source: "fallback",
  };
}

export async function loadWorkspaceData(): Promise<WorkspaceData> {
  try {
    const [snapshot, commands] = await Promise.all([
      invoke<BootstrapSnapshot>("get_bootstrap_snapshot"),
      invoke<NativeCommandSpec[]>("get_command_catalog"),
    ]);

    return {
      snapshot,
      commands,
      source: "tauri",
    };
  } catch {
    return createFallbackWorkspace();
  }
}
