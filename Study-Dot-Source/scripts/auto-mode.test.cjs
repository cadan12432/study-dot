const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

test("study mode skips unchanged screens, throttles changes, and stops", async () => {
  const elements = new Map();
  function makeElement() {
    return {
      disabled: false, value: "", textContent: "", listeners: {},
      classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(name, fn) { this.listeners[name] = fn; },
      setAttribute() {}, replaceChildren() {}, append() {}
    };
  }
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeElement());
      return elements.get(id);
    },
    createElement: makeElement
  };
  let time = 1_000_000;
  let shade = 40;
  let captureCount = 0;
  let analysisCount = 0;
  let overlaysShown = 0;
  let overlaysHidden = 0;
  const timers = [];
  const api = {
    platform: "darwin",
    getSettings: async () => ({ preferences: { dotSize: 10 } }),
    listScreens: async () => [{ id: "screen1", name: "Display", thumbnailDataUrl: "data:" }],
    captureScreen: async () => ({ captureId: String(++captureCount), fingerprint: Array(4096).fill(shade), previewDataUrl: "data:", imageSize: { width: 100, height: 100 } }),
    releaseCapture: async () => {},
    analyzeCapture: async (captureId) => { analysisCount++; return { captureId, answers: [{ x: 10, y: 10, confidence: 0.9 }] }; },
    showOverlay: async () => { overlaysShown++; return { shownDots: 1 }; },
    hideOverlay: async () => { overlaysHidden++; }
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const tick = async (elapsed) => {
    time += elapsed;
    const timer = timers.shift();
    assert.ok(timer, "expected scheduled screen check");
    timer();
    await flush();
    await flush();
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/renderer/renderer.js"), "utf8"), {
    document, window: { studyAssistant: api }, Date: { now: () => time },
    setTimeout: (callback) => { timers.push(callback); }, Error, Promise
  });
  await flush();
  elements.get("start-study").listeners.click();
  await flush();
  await flush();
  assert.equal(analysisCount, 1);
  assert.equal(overlaysShown, 1);

  await tick(2500);
  assert.equal(analysisCount, 1, "unchanged screen must not call Gemini");
  shade = 200;
  await tick(2500);
  assert.equal(overlaysHidden, 1, "stale overlay is hidden after the screen changes");
  await tick(2500);
  assert.equal(analysisCount, 1, "the minimum gap must be respected");
  await tick(30000);
  assert.equal(analysisCount, 2, "a stable changed screen is analyzed after the gap");
  assert.equal(overlaysShown, 2);

  elements.get("stop-study").listeners.click();
  await flush();
  assert.equal(overlaysHidden, 2);
  const capturesAtStop = captureCount;
  if (timers.length) await tick(2500);
  assert.equal(captureCount, capturesAtStop, "stopping must prevent further captures");
});
