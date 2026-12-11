import assert from "node:assert/strict";
import test from "node:test";
import { normalizePreferences, parseAnswerDots } from "./contracts";

test("normalizes overlay settings to safe bounds", () => {
  assert.deepEqual(normalizePreferences({ confidenceThreshold: 3, dotSize: 1 }), {
    confidenceThreshold: 1,
    dotSize: 4
  });
  assert.deepEqual(normalizePreferences({ confidenceThreshold: 0.813, dotSize: 10.7 }), {
    confidenceThreshold: 0.81,
    dotSize: 11
  });
});

test("accepts only valid model coordinates", () => {
  const dots = parseAnswerDots(
    {
      answers: [
        { x: 25, y: 50, confidence: 0.9, optionLabel: "B" },
        { x: -1, y: 2, confidence: 0.8 },
        { x: 90, y: 50, confidence: 1.2 },
        { x: 101, y: 10, confidence: 0.8 }
      ]
    },
    { width: 100, height: 100 }
  );

  assert.deepEqual(dots, [{ x: 25, y: 50, confidence: 0.9, optionLabel: "B", questionNumber: undefined }]);
});
