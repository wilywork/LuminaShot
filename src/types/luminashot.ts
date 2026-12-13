export type StudioPhase = "idle" | "capturing" | "selecting" | "editing";
export type CaptureSource = "native-desktop" | "imported";
export type AnnotationTool =
  | "rectangle"
  | "arrow"
  | "line"
  | "circle"
  | "pencil"
  | "highlight"
  | "solid"
  | "text"
  | "blur"
  | "pixelate"
  | "number";
export type HistoryAction = "saved" | "copied";
export type CaptureMode = "full-screen" | "monitor" | "window" | "region";
export type CaptureQuickAction =
  | "annotate-arrow"
  | "annotate-rectangle"
  | "annotate-text"
  | "copy"
  | "copy-path"
  | "open-app"
  | "print"
  | "reveal"
  | "save";

export interface Region {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface CaptureAsset {
  createdAt: string;
  cursorX?: number;
  cursorY?: number;
  dataUrl: string;
  filePath?: string;
  height: number;
  id: string;
  mode: CaptureMode;
  name: string;
  source: CaptureSource;
  virtualX: number;
  virtualY: number;
  width: number;
}

export interface NativeCapturePayload {
  createdAt: string;
  cursorX?: number;
  cursorY?: number;
  height: number;
  id: string;
  imagePath: string;
  mode: CaptureMode;
  virtualX: number;
  virtualY: number;
  width: number;
}

export interface NativeMonitorInfo {
  friendlyName: string;
  height: number;
  id: number;
  isPrimary: boolean;
  name: string;
  scaleFactor: number;
  width: number;
  x: number;
  y: number;
}

export interface NativeSavedCapturePayload {
  directory: string;
  fileName: string;
  path: string;
}

export type ClipboardItemKind = "text" | "image" | "code" | "color" | "url";

export interface ClipboardItem {
  id: string;
  kind: ClipboardItemKind;
  thumbnail?: string;
  preview: string;
  byteSize: number;
  width?: number;
  height?: number;
  pinned: boolean;
  copiedAt: string;
}

export interface ClipboardHistoryConfig {
  enabled: boolean;
  maxItems: number;
  clearOnExit: boolean;
  paused: boolean;
  autoPaste?: boolean;
  persistHistory?: boolean;
}

export interface RecordingAudioOptions {
  microphone: boolean;
  systemAudio: boolean;
}

export type RecordingQuality = "compact" | "balanced" | "high";

export interface EditorSettings {
  captureDelaySeconds: number;
  color: string;
  debug: boolean;
  fileNamePrefix: string;
  format?: "png" | "jpeg" | "webp";
  saveDirectory?: string;
  theme?: "dark" | "light";
  service: {
    launchAtLoginEnabled: boolean;
    serviceModeEnabled: boolean;
  };
  clipboard?: ClipboardHistoryConfig;
  recordingAudio?: RecordingAudioOptions;
  recordingQuality?: RecordingQuality;
  recordingFps?: number;
  recordingCountdownSeconds?: number;
  shortcuts: {
    captureFullscreen: string;
    captureMonitor: string;
    captureRegion: string;
    clipboardHistory?: string;
  };
  strokeWidth: number;
}

export interface NativeServiceCapabilities {
  canInstallServiceMode: boolean;
  canMinimizeToTray: boolean;
  canToggleLaunchAtLogin: boolean;
}

export interface NativeServiceStatus {
  capabilities: NativeServiceCapabilities;
  detail: string;
  launchAtLoginEnabled: boolean;
  os: string;
  serviceModeEnabled: boolean;
}

export type LinuxShortcutSessionType = "x11" | "wayland" | "unknown";

export type LinuxShortcutHealth =
  | "waiting-session"
  | "working"
  | "conflict"
  | "unsupported"
  | "permission-pending";

export interface LinuxShortcutDiagnostics {
  sessionType: LinuxShortcutSessionType;
  selectedBackend: string;
  backendSelected: string;
  appIdCurrent: string;
  desktopFileDetected: boolean;
  portalAvailable: boolean;
  portalRegistered: boolean;
  portalBackendName: string | null;
  portalBindResponse: string | null;
  portalListResponse: string | null;
  shortcutRegistered: boolean;
  requestedAccelerator: string;
  effectiveAccelerator: string;
  registrationError: string | null;
  keyConflict: string | null;
  conflictDetected: boolean;
  startupRetryCount: number;
  permissionsStatus: string;
  appIdOk: boolean;
  desktopFileOk: boolean;
  backendSupported: boolean;
  status: LinuxShortcutHealth;
  notes: string[];
}

export interface LinuxPortalIdentityStatus {
  appId: string;
  desktopFilePath: string | null;
  desktopFileDetected: boolean;
  desktopFileValid: boolean;
  iconDetected: boolean;
  portalAvailable: boolean;
  portalRegistered: boolean;
  portalNameOwner: string | null;
  registrationError: string | null;
  metadataValid: boolean;
}

export interface AnnotationPoint {
  x: number;
  y: number;
}

export interface RectangleAnnotation {
  color: string;
  height: number;
  id: string;
  kind: "rectangle";
  strokeWidth: number;
  width: number;
  x: number;
  y: number;
}

export interface ArrowAnnotation {
  color: string;
  fromX: number;
  fromY: number;
  id: string;
  kind: "arrow";
  strokeWidth: number;
  toX: number;
  toY: number;
}

export interface LineAnnotation {
  color: string;
  fromX: number;
  fromY: number;
  id: string;
  kind: "line";
  strokeWidth: number;
  toX: number;
  toY: number;
}

export interface CircleAnnotation {
  color: string;
  height: number;
  id: string;
  kind: "circle";
  strokeWidth: number;
  width: number;
  x: number;
  y: number;
}

export interface PencilAnnotation {
  color: string;
  id: string;
  kind: "pencil";
  points: AnnotationPoint[];
  strokeWidth: number;
}

export interface HighlightAnnotation {
  color: string;
  height: number;
  id: string;
  kind: "highlight";
  opacity: number;
  width: number;
  x: number;
  y: number;
}

export interface SolidAnnotation {
  color: string;
  height: number;
  id: string;
  kind: "solid";
  width: number;
  x: number;
  y: number;
}

export interface TextAnnotation {
  color: string;
  fontSize: number;
  id: string;
  kind: "text";
  text: string;
  x: number;
  y: number;
}

export interface BlurAnnotation {
  height: number;
  id: string;
  kind: "blur";
  radius: number;
  width: number;
  x: number;
  y: number;
}

export interface PixelateAnnotation {
  blockSize: number;
  height: number;
  id: string;
  kind: "pixelate";
  width: number;
  x: number;
  y: number;
}

export interface NumberAnnotation {
  color: string;
  id: string;
  kind: "number";
  radius: number;
  value: number;
  x: number;
  y: number;
}

export type Annotation =
  | RectangleAnnotation
  | ArrowAnnotation
  | LineAnnotation
  | CircleAnnotation
  | PencilAnnotation
  | HighlightAnnotation
  | SolidAnnotation
  | TextAnnotation
  | BlurAnnotation
  | PixelateAnnotation
  | NumberAnnotation;

export interface HistoryEntry {
  action: HistoryAction;
  createdAt: string;
  filePath?: string;
  height: number;
  id: string;
  perceptualHash: string;
  source: CaptureSource;
  dataUrl?: string;
  thumbnailDataUrl: string;
  title: string;
  width: number;
}

export type CaptureOverlayResult =
  | {
      status: "cancelled" | "recording";
    }
  | {
      action: CaptureQuickAction;
      asset: CaptureAsset;
      annotations?: Annotation[];
      status: "confirmed";
    }
  | {
      message: string;
      status: "error";
    };

export interface CaptureOverlayOpenPayload {
  capture: CaptureAsset;
  color: string;
  fileNamePrefix: string;
  preferredTool: AnnotationTool;
  recordingAudio?: RecordingAudioOptions;
  recordingIntent?: boolean;
  recordingQuality?: RecordingQuality;
  recordingFps?: number;
  recordingCountdownSeconds?: number;
  strokeWidth: number;
  viewport?: Region;
  viewports?: Region[];
}
