import assert from "node:assert/strict";
import test from "node:test";
import { normalizePreferences, parseAnswerDots, parseNormalizedAnswerDots } from "./contracts";

test("normalizes overlay settings to safe bounds", () => {
  assert.deepEqual(normalizePreferences({ dotSize: 1 }), {
    dotSize: 4
  });
  assert.deepEqual(normalizePreferences({ dotSize: 10.7 }), {
    dotSize: 11
  });
});

test("scales model coordinates from a 0–1000 square to the captured display", () => {
  const dots = parseNormalizedAnswerDots({ answers: [
    { x: 105, y: 500, confidence: 0.99 },
    { x: 1001, y: 500, confidence: 0.99 }
  ] }, { width: 1000, height: 700 });
  assert.equal(dots.length, 1);
  assert.equal(dots[0]?.x, 93);
  assert.equal(dots[0]?.y, 350);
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
