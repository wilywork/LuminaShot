import { nativeMessage } from "../i18n/native";
import { EditorStage } from "../features/studio/components/EditorStage";
import { HomeStage } from "../features/studio/components/HomeStage";
import { SelectionStage } from "../features/studio/components/SelectionStage";
import { useLuminaShotStudio } from "../features/studio/useLuminaShotStudio";

export function AppShell() {
  const studio = useLuminaShotStudio();

  if (studio.phase === "selecting" && studio.sourceCapture) {
    return (
      <SelectionStage
        capture={studio.sourceCapture}
        onCancel={studio.resetStudio}
        onConfirm={studio.confirmSelection}
        onSelectFull={studio.useFullCapture}
        onSelectionChange={studio.setSelection}
        selection={studio.selection}
      />
    );
  }

  return (
    <div className="shell-root">
      {studio.errorMessage ? (
        <div className="global-error-banner">{nativeMessage(studio.errorMessage)}</div>
      ) : null}

      {studio.phase === "idle" || studio.phase === "capturing" ? (
        <HomeStage
          fileInputRef={studio.fileInputRef}
          history={studio.history}
          linuxPortalIdentityStatus={studio.linuxPortalIdentityStatus}
          linuxShortcutDiagnostics={studio.linuxShortcutDiagnostics}
          monitors={studio.monitors}
          notice={studio.notice ? nativeMessage(studio.notice) : studio.notice}
          isClipboardModalOpen={studio.isClipboardModalOpen}
          onToggleClipboardModal={() => studio.setIsClipboardModalOpen(!studio.isClipboardModalOpen)}
          onEditImage={studio.editImageFromDataUrl}
          onImport={studio.importFile}
          onSelectedMonitorChange={studio.setSelectedMonitorId}
          onSetLaunchAtLoginEnabled={studio.setLaunchAtLoginEnabled}
          onSetServiceModeEnabled={studio.setServiceModeEnabled}
          onResetSettings={studio.resetSettings}
          onRequestImport={studio.requestImport}
          onStartFullscreenCapture={studio.startFullscreenCapture}
          onStartActiveWindowCapture={studio.startActiveWindowCapture}
          onStartMonitorCapture={studio.startMonitorCapture}
          onStartCapture={studio.startScreenCapture}
          onStartRecordingSelection={studio.startRecordingSelection}
          onUpdateSettings={studio.updateSettings}
          phase={studio.phase}
          selectedMonitorId={studio.selectedMonitorId}
          serviceBusy={studio.serviceBusy}
          serviceStatus={studio.serviceStatus}
          settings={studio.settings}
          onHistoryCopy={studio.copyHistoryEntry}
          onHistoryReveal={studio.revealHistoryEntry}
          onHistoryEdit={studio.editHistoryEntry}
          onHistoryDelete={studio.deleteHistoryEntry}
          onHistoryClear={studio.clearAllHistory}
          onOpenCapturesFolder={studio.openCapturesFolder}
          onOpenDebugLogFolder={studio.openDebugLogFolder}
          onNotice={studio.setNotice}
        />
      ) : null}

      {studio.phase === "editing" && studio.editorCapture ? (
        <EditorStage
          activeTool={studio.activeTool}
          annotations={studio.annotations}
          capture={studio.editorCapture}
          history={studio.history}
          linuxPortalIdentityStatus={studio.linuxPortalIdentityStatus}
          linuxShortcutDiagnostics={studio.linuxShortcutDiagnostics}
          monitors={studio.monitors}
          notice={studio.notice ? nativeMessage(studio.notice) : studio.notice}
          onAnnotationsChange={studio.setAnnotations}
          onBack={studio.resetStudio}
          onClear={studio.clearAnnotations}
          onCopy={studio.copyCurrentComposition}
          onHistoryClear={studio.clearAllHistory}
          onHistoryCopy={studio.copyHistoryEntry}
          onHistoryDelete={studio.deleteHistoryEntry}
          onHistoryEdit={studio.editHistoryEntry}
          onHistoryReveal={studio.revealHistoryEntry}
          onNewCapture={studio.resetStudio}
          onOpenCapturesFolder={studio.openCapturesFolder}
          onOpenDebugLogFolder={studio.openDebugLogFolder}
          onOpenInApp={studio.openCurrentInDefaultApp}
          onPrint={studio.printCurrentComposition}
          onRedo={studio.redoLastAnnotation}
          onResetSettings={studio.resetSettings}
          onSave={studio.saveCurrentComposition}
          onSelectedMonitorChange={studio.setSelectedMonitorId}
          onSetLaunchAtLoginEnabled={studio.setLaunchAtLoginEnabled}
          onSetServiceModeEnabled={studio.setServiceModeEnabled}
          onToolChange={studio.setActiveTool}
          onUndo={studio.undoLastAnnotation}
          onUpdateSettings={studio.updateSettings}
          redoCount={studio.redoStack.length}
          selectedMonitorId={studio.selectedMonitorId}
          serviceBusy={studio.serviceBusy}
          serviceStatus={studio.serviceStatus}
          settings={studio.settings}
        />
      ) : null}
    </div>
  );
}
