import { useState, type RefObject } from "react";
import type {
  EditorSettings,
  HistoryEntry,
  LinuxPortalIdentityStatus,
  LinuxShortcutDiagnostics,
  NativeMonitorInfo,
  NativeServiceStatus,
  StudioPhase,
} from "../../../types/luminashot";
import { DEFAULT_CLIPBOARD_CONFIG } from "../../../lib/clipboardHistory";
import { detectLinuxPlatform, detectWindowsPlatform } from "../../../lib/overlayWindow";
import { DEFAULT_RECORDING_AUDIO, normalizeRecordingCountdownSeconds, normalizeRecordingFps, normalizeRecordingQuality } from "../../../lib/recordingPreferences";
import { TopBar } from "./TopBar";
import { CaptureModeCards, type CaptureModeType } from "./CaptureModeCards";
import { RecentHistoryList } from "./RecentHistoryList";
import { FooterBar } from "./FooterBar";
import { HistoryModal } from "./HistoryModal";
import { ShortcutsModal } from "./ShortcutsModal";
import { SettingsModal, type SettingsSection } from "./SettingsModal";
import { ClipboardHistoryModal } from "./ClipboardHistoryModal";
import { HomeClipboardCard, HomeRecordingCard } from "./HomeControlCards";

interface HomeStageProps {
  fileInputRef: RefObject<HTMLInputElement | null>;
  history: HistoryEntry[];
  linuxPortalIdentityStatus: LinuxPortalIdentityStatus | null;
  linuxShortcutDiagnostics: LinuxShortcutDiagnostics | null;
  notice: string | null;
  isClipboardModalOpen?: boolean;
  onToggleClipboardModal?: () => void;
  onEditImage?: (dataUrl: string, width?: number, height?: number) => void;
  onImport: (file: File | null) => void;
  onRequestImport: () => void;
  onStartFullscreenCapture: () => void;
  onStartActiveWindowCapture: () => void;
  onStartMonitorCapture: () => void;
  onStartCapture: () => void;
  onStartRecordingSelection: () => Promise<void>;
  onSelectedMonitorChange: (monitorId: number) => void;
  onSetLaunchAtLoginEnabled: (enabled: boolean) => void;
  onSetServiceModeEnabled: (enabled: boolean) => void;
  onResetSettings: () => void;
  onUpdateSettings: (nextValues: Partial<EditorSettings>) => Promise<void> | void;
  monitors: NativeMonitorInfo[];
  phase: StudioPhase;
  selectedMonitorId: number | null;
  serviceBusy: boolean;
  serviceStatus: NativeServiceStatus | null;
  settings: EditorSettings;
  onHistoryCopy: (entry: HistoryEntry) => void;
  onHistoryReveal: (entry: HistoryEntry) => void;
  onHistoryEdit: (entry: HistoryEntry) => void;
  onHistoryDelete?: (id: string) => void;
  onHistoryClear?: () => void;
  onOpenCapturesFolder?: () => void;
  onOpenDebugLogFolder: () => void;
  onNotice?: (message: string) => void;
}

export function HomeStage({
  fileInputRef,
  history,
  linuxPortalIdentityStatus,
  linuxShortcutDiagnostics,
  notice,
  isClipboardModalOpen,
  onToggleClipboardModal,
  onEditImage,
  onImport,
  onRequestImport,
  onStartFullscreenCapture,
  onStartActiveWindowCapture,
  onStartMonitorCapture,
  onStartCapture,
  onStartRecordingSelection,
  onSelectedMonitorChange,
  onSetLaunchAtLoginEnabled,
  onSetServiceModeEnabled,
  onResetSettings,
  onUpdateSettings,
  monitors,
  phase,
  selectedMonitorId,
  serviceBusy,
  serviceStatus,
  settings,
  onHistoryCopy,
  onHistoryReveal,
  onHistoryEdit,
  onHistoryDelete,
  onHistoryClear,
  onOpenCapturesFolder,
  onOpenDebugLogFolder,
  onNotice,
}: HomeStageProps) {
  const isCapturing = phase === "capturing";
  const [activeMode, setActiveMode] = useState<CaptureModeType>("region");
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  const [openingRecording, setOpeningRecording] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isFullHistoryOpen, setIsFullHistoryOpen] = useState(false);
  const [isLocalClipboardOpen, setIsLocalClipboardOpen] = useState(false);
  const isClipboardOpen = isClipboardModalOpen ?? isLocalClipboardOpen;
  const clipboard = settings.clipboard ?? DEFAULT_CLIPBOARD_CONFIG;
  const recordingAvailable = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
    && (detectWindowsPlatform() || detectLinuxPlatform());
  const handleToggleClipboard = () => {
    if (!clipboard.enabled) return;
    if (onToggleClipboardModal) {
      onToggleClipboardModal();
    } else {
      setIsLocalClipboardOpen((prev) => !prev);
    }
  };

  async function handleRecordingSelection() {
    if (isCapturing || openingRecording) return;
    setOpeningRecording(true);
    try {
      await onStartRecordingSelection();
    } finally {
      setOpeningRecording(false);
    }
  }

  function handleExecuteCapture() {
    if (isCapturing) return;

    switch (activeMode) {
      case "region":
        onStartCapture();
        break;
      case "fullscreen":
        onStartFullscreenCapture();
        break;
      case "window":
        onStartActiveWindowCapture();
        break;
      case "monitor":
        onStartMonitorCapture();
        break;
    }
  }

  function handleToggleTheme() {
    const nextTheme = (settings.theme || "dark") === "dark" ? "light" : "dark";
    onUpdateSettings({ theme: nextTheme });
  }

  function handleOpenCapturesFolder() {
    if (onOpenCapturesFolder) {
      onOpenCapturesFolder();
    } else if (history.length > 0) {
      onHistoryReveal(history[0]);
    }
  }

  return (
    <div className={`lumina-app-container ${settings.theme === "light" ? "lumina-theme-light" : "lumina-theme-dark"}`}>
      {/* 1. Custom Titlebar TopBar */}
      <TopBar
        onOpenSettings={() => setSettingsSection("capture")}
        onOpenClipboardHistory={handleToggleClipboard}
        isClipboardEnabled={!!settings.clipboard?.enabled}
        theme={settings.theme || "dark"}
        onToggleTheme={handleToggleTheme}
      />

      {/* Notice Banner */}
      {notice && (
        <div className="lumina-notice-toast">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <span>{notice}</span>
        </div>
      )}

      {/* Main 2-Column Dashboard */}
      <main className="lumina-dashboard-layout">
        <div className="lumina-dashboard-col-left">
          <CaptureModeCards
            activeMode={activeMode}
            onSelectMode={setActiveMode}
            onExecuteCapture={handleExecuteCapture}
            onRequestImport={onRequestImport}
            isCapturing={isCapturing}
            showCaptureProgress={!openingRecording}
            monitors={monitors}
            selectedMonitorId={selectedMonitorId}
            onSelectedMonitorChange={onSelectedMonitorChange}
            captureDelaySeconds={settings.captureDelaySeconds}
            onCaptureDelayChange={(captureDelaySeconds) => onUpdateSettings({ captureDelaySeconds })}
          />

          <HomeRecordingCard
            audio={settings.recordingAudio ?? DEFAULT_RECORDING_AUDIO}
            quality={normalizeRecordingQuality(settings.recordingQuality)}
            fps={normalizeRecordingFps(settings.recordingFps)}
            countdownSeconds={normalizeRecordingCountdownSeconds(settings.recordingCountdownSeconds)}
            onCountdownChange={(recordingCountdownSeconds) => onUpdateSettings({ recordingCountdownSeconds })}
            onFpsChange={(recordingFps) => onUpdateSettings({ recordingFps })}
            onQualityChange={(recordingQuality) => onUpdateSettings({ recordingQuality })}
            available={recordingAvailable}
            busy={isCapturing || openingRecording}
            opening={openingRecording}
            onAudioChange={(recordingAudio) => onUpdateSettings({ recordingAudio })}
            onSelectRegion={() => void handleRecordingSelection()}
          />

          <HomeClipboardCard
            config={clipboard}
            onUpdateConfig={(next) => onUpdateSettings({ clipboard: next })}
            onOpenHistory={handleToggleClipboard}
            onOpenSettings={() => setSettingsSection("clipboard")}
          />

          {/* Hidden file input for import */}
          <input
            accept="image/*"
            className="hidden-input"
            onChange={(event) => onImport(event.currentTarget.files?.[0] ?? null)}
            ref={fileInputRef}
            type="file"
          />
        </div>

        {/* Right Column: Histórico recente */}
        <div className="lumina-dashboard-col-right">
          <RecentHistoryList
            history={history}
            onHistoryCopy={onHistoryCopy}
            onHistoryReveal={onHistoryReveal}
            onHistoryEdit={onHistoryEdit}
            onHistoryDelete={onHistoryDelete}
            onOpenFullHistory={() => setIsFullHistoryOpen(true)}
          />
        </div>
      </main>

      {/* 3. Global Footer Bar */}
      <FooterBar
        onOpenShortcuts={() => setIsShortcutsOpen(true)}
      />

      {/* Modals */}
      <HistoryModal
        isOpen={isFullHistoryOpen}
        onClose={() => setIsFullHistoryOpen(false)}
        history={history}
        onHistoryCopy={onHistoryCopy}
        onHistoryReveal={onHistoryReveal}
        onHistoryEdit={onHistoryEdit}
        onHistoryDelete={onHistoryDelete}
        onHistoryClear={onHistoryClear}
        onOpenCapturesFolder={handleOpenCapturesFolder}
      />

      <ShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
        settings={settings}
      />

      <SettingsModal
        key={settingsSection}
        initialSection={settingsSection ?? undefined}
        isOpen={settingsSection !== null}
        onClose={() => setSettingsSection(null)}
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onResetSettings={onResetSettings}
        onOpenCapturesFolder={handleOpenCapturesFolder}
        serviceBusy={serviceBusy}
        serviceStatus={serviceStatus}
        onSetServiceModeEnabled={onSetServiceModeEnabled}
        onSetLaunchAtLoginEnabled={onSetLaunchAtLoginEnabled}
        onOpenDebugLogFolder={onOpenDebugLogFolder}
        monitors={monitors}
        selectedMonitorId={selectedMonitorId}
        onSelectedMonitorChange={onSelectedMonitorChange}
        linuxPortalIdentityStatus={linuxPortalIdentityStatus}
        linuxShortcutDiagnostics={linuxShortcutDiagnostics}
      />

      <ClipboardHistoryModal
        isOpen={isClipboardOpen && !!settings.clipboard?.enabled}
        onClose={() =>
          onToggleClipboardModal ? onToggleClipboardModal() : setIsLocalClipboardOpen(false)
        }
        config={clipboard}
        onUpdateConfig={(next) => onUpdateSettings({ clipboard: next })}
        onEditImage={onEditImage}
        onNotice={onNotice}
      />
    </div>
  );
}
