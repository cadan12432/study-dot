import { contextBridge, ipcRenderer } from "electron";
import type { AnalysisSummary, AppSettings, CaptureSummary, Preferences, ScreenSource } from "./shared/contracts";

contextBridge.exposeInMainWorld("studyAssistant", {
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke("settings:get"),
  savePreferences: (preferences: Partial<Preferences>): Promise<Preferences> =>
    ipcRenderer.invoke("settings:save-preferences", preferences),
  listScreens: (): Promise<ScreenSource[]> => ipcRenderer.invoke("screen:list"),
  captureScreen: (sourceId: string): Promise<CaptureSummary> =>
    ipcRenderer.invoke("screen:capture", sourceId),
  analyzeCapture: (captureId: string): Promise<AnalysisSummary> =>
    ipcRenderer.invoke("analysis:run", captureId),
  showOverlay: (captureId: string, answers: AnalysisSummary["answers"], preferences: Preferences) =>
    ipcRenderer.invoke("overlay:show", captureId, answers, preferences) as Promise<{ shownDots: number }>,
  hideOverlay: (): Promise<void> => ipcRenderer.invoke("overlay:hide")
});
