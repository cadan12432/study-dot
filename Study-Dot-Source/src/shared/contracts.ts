export interface Preferences {
  dotSize: number;
}

export interface AnswerDot {
  questionNumber?: number;
  optionLabel?: string;
  x: number;
  y: number;
  confidence: number;
}

export interface ImageSize {
  width: number;
  height: number;
}

export interface CaptureSummary {
  captureId: string;
  sourceId: string;
  displayId: string;
  previewDataUrl: string;
  imageSize: ImageSize;
  fingerprint: number[];
}

export interface AnalysisSummary {
  captureId: string;
  answers: AnswerDot[];
}

export interface AppSettings {
  preferences: Preferences;
}

export interface ScreenSource {
  id: string;
  displayId: string;
  name: string;
  thumbnailDataUrl: string;
}

export const DEFAULT_PREFERENCES: Preferences = {
  dotSize: 10
};

export const MINIMUM_CONFIDENCE = 0.8;

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

/** Limits user settings to values that keep the overlay readable. */
export function normalizePreferences(value: Partial<Preferences> | undefined): Preferences {
  const dotSize = finiteNumber(value?.dotSize);

  return {
    dotSize: Math.round(clamp(dotSize ?? DEFAULT_PREFERENCES.dotSize, 4, 48))
  };
}

/**
 * Treats model output as untrusted. Coordinates must remain inside the exact
 * captured image so a model response cannot create arbitrary overlay content.
 */
export function parseAnswerDots(value: unknown, imageSize: ImageSize): AnswerDot[] {
  if (!value || typeof value !== "object" || !Array.isArray((value as { answers?: unknown }).answers)) {
    return [];
  }

  return (value as { answers: unknown[] }).answers.flatMap((candidate) => {
    if (!candidate || typeof candidate !== "object") return [];
    const record = candidate as Record<string, unknown>;
    const x = finiteNumber(record.x);
    const y = finiteNumber(record.y);
    const confidence = finiteNumber(record.confidence);
    if (
      x === undefined ||
      y === undefined ||
      confidence === undefined ||
      x < 0 ||
      y < 0 ||
      x > imageSize.width ||
      y > imageSize.height ||
      confidence < 0 ||
      confidence > 1
    ) {
      return [];
    }

    const questionNumber = finiteNumber(record.questionNumber);
    const optionLabel = typeof record.optionLabel === "string" ? record.optionLabel.slice(0, 12) : undefined;
    return [{ x, y, confidence, questionNumber, optionLabel }];
  });
}

/** Convert the option label's left edge to a dot just to its left. */
export function parseNormalizedAnswerDots(value: unknown, imageSize: ImageSize): AnswerDot[] {
  return parseAnswerDots(value, { width: 1000, height: 1000 }).map((answer) => ({
    ...answer,
    x: Math.max(0, (answer.x / 1000) * imageSize.width - Math.max(12, Math.min(30, imageSize.width * 0.012))),
    y: (answer.y / 1000) * imageSize.height
  }));
}
