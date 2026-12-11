import type { AnalysisSummary, AppSettings, CaptureSummary, Preferences, ScreenSource } from "../shared/contracts";

declare global {
  interface Window {
    studyAssistant: {
      getSettings(): Promise<AppSettings>;
      savePreferences(preferences: Partial<Preferences>): Promise<Preferences>;
      listScreens(): Promise<ScreenSource[]>;
      captureScreen(sourceId: string): Promise<CaptureSummary>;
      analyzeCapture(captureId: string): Promise<AnalysisSummary>;
      showOverlay(
        captureId: string,
        answers: AnalysisSummary["answers"],
        preferences: Preferences
      ): Promise<{ shownDots: number }>;
      hideOverlay(): Promise<void>;
    };
  }
}

export {};
