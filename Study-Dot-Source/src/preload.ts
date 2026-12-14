import { contextBridge, ipcRenderer } from "electron";
import type { AnalysisSummary, AppSettings, CaptureSummary, Preferences, ScreenSource } from "./shared/contracts";

contextBridge.exposeInMainWorld("studyAssistant", {
  platform: process.platform,
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke("settings:get"),
  savePreferences: (preferences: Partial<Preferences>): Promise<Preferences> =>
    ipcRenderer.invoke("settings:save-preferences", preferences),
  listScreens: (): Promise<ScreenSource[]> => ipcRenderer.invoke("screen:list"),
  openScreenSettings: (): Promise<void> => ipcRenderer.invoke("screen:open-settings"),
  captureScreen: (sourceId: string): Promise<CaptureSummary> =>
    ipcRenderer.invoke("screen:capture", sourceId),
  releaseCapture: (captureId: string): Promise<void> => ipcRenderer.invoke("screen:release", captureId),
  analyzeCapture: (captureId: string): Promise<AnalysisSummary> =>
    ipcRenderer.invoke("analysis:run", captureId),
  showOverlay: (captureId: string, answers: AnalysisSummary["answers"], preferences: Preferences) =>
    ipcRenderer.invoke("overlay:show", captureId, answers, preferences) as Promise<{ shownDots: number }>,
  hideOverlay: (): Promise<void> => ipcRenderer.invoke("overlay:hide")
});
