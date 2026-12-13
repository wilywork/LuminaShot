export type CaptureMode = "full-screen" | "monitor" | "window" | "region";
export type BuildStatus = "scaffolded" | "planned";
export type ChecklistStatus = "ready" | "scaffolded" | "planned";
export type RoadmapStatus = "current" | "next" | "later";
export type CommandReadiness = "available" | "planned";
export type WorkspaceDataSource = "tauri" | "fallback";

export interface AppManifest {
  currentPhase: string;
  name: string;
  slogan: string;
  status: string;
  summary: string;
  version: string;
}

export interface Pillar {
  detail: string;
  label: string;
}

export interface ArchitectureLayer {
  ownership: string;
  summary: string;
  title: string;
}

export interface CaptureModeCard {
  description: string;
  id: CaptureMode;
  status: BuildStatus;
  title: string;
  trigger: string;
}

export interface EditorTool {
  name: string;
  purpose: string;
  status: BuildStatus;
}

export interface SettingsArea {
  name: string;
  status: BuildStatus;
  summary: string;
}

export interface ShortcutPreset {
  keys: string;
  purpose: string;
  status: BuildStatus;
}

export interface HistoryItem {
  action: string;
  capturedAt: string;
  mode: CaptureMode;
  title: string;
}

export interface PlatformNote {
  considerations: string[];
  focus: string;
  platform: "Windows" | "Linux";
}

export interface RoadmapPhase {
  deliverables: string[];
  focus: string;
  phase: string;
  status: RoadmapStatus;
  title: string;
}

export interface ChecklistItem {
  label: string;
  status: ChecklistStatus;
}

export interface BootstrapSnapshot {
  acceptanceChecklist: ChecklistItem[];
  app: AppManifest;
  architecture: ArchitectureLayer[];
  captureModes: CaptureModeCard[];
  editorTools: EditorTool[];
  exportActions: string[];
  historyPreview: HistoryItem[];
  pillars: Pillar[];
  platformNotes: PlatformNote[];
  roadmap: RoadmapPhase[];
  settingsAreas: SettingsArea[];
  shortcutPresets: ShortcutPreset[];
}

export interface NativeCommandSpec {
  name: string;
  purpose: string;
  readiness: CommandReadiness;
  signature: string;
}

export interface WorkspaceData {
  commands: NativeCommandSpec[];
  snapshot: BootstrapSnapshot;
  source: WorkspaceDataSource;
}
