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
  const scripts = ["scroll-tracker.js", "renderer.js"]
    .map((file) => fs.readFileSync(path.join(__dirname, "../dist/renderer", file), "utf8"));
  vm.runInNewContext(scripts.join("\n"), {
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

test("scrolling moves existing dots without another model request", async () => {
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
    getElementById(id) { if (!elements.has(id)) elements.set(id, makeElement()); return elements.get(id); },
    createElement: makeElement
  };
  let offset = 0;
  let count = 0;
  let requests = 0;
  let time = 1_000_000;
  let resolveSecond;
  const shown = [];
  const timers = [];
  const page = () => {
    const pixels = Array(128 * 128).fill(248);
    for (let y = 0; y < 18; y++) for (let x = 0; x < 128; x++) pixels[y * 128 + x] = 100;
    for (let i = 0; i < 17; i++) {
      const y = 26 + i * 5 + offset;
      if (y < 19 || y >= 120) continue;
      for (let x = 22; x < 105 - (i * 13) % 37; x++) {
        if ((x + i) % 6 !== 0) pixels[y * 128 + x] = 30 + (i * 7) % 80;
      }
    }
    return pixels;
  };
  const api = {
    platform: "darwin",
    getSettings: async () => ({ preferences: { dotSize: 10 } }),
    listScreens: async () => [{ id: "screen1", name: "Display", thumbnailDataUrl: "data:" }],
    captureScreen: async () => ({ captureId: String(++count), fingerprint: page(), previewDataUrl: "data:", imageSize: { width: 1280, height: 1280 } }),
    releaseCapture: async () => {},
    analyzeCapture: async (captureId) => {
      requests++;
      if (requests === 2) return new Promise((resolve) => { resolveSecond = resolve; });
      return { captureId, answers: [{ x: 250, y: 500, confidence: 0.9 }] };
    },
    showOverlay: async (_id, answers) => { shown.push(answers.map((answer) => ({ ...answer }))); return { shownDots: answers.length }; },
    hideOverlay: async () => {}
  };
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const tick = async (elapsed = 1000) => { time += elapsed; const timer = timers.shift(); assert.ok(timer); timer(); await flush(); await flush(); };
  const scripts = ["scroll-tracker.js", "renderer.js"]
    .map((file) => fs.readFileSync(path.join(__dirname, "../dist/renderer", file), "utf8"));
  vm.runInNewContext(scripts.join("\n"), {
    document, window: { studyAssistant: api }, Date: { now: () => time },
    setTimeout: (callback) => { timers.push(callback); }, Error, Promise
  });
  await flush();
  elements.get("start-study").listeners.click();
  await flush();
  await flush();
  assert.equal(requests, 1);
  assert.equal(shown[0][0].y, 500);

  offset = -9;
  await tick();
  assert.equal(requests, 1, "scrolling should not immediately request Gemini");
  assert.equal(shown.at(-1)[0].y, 410, "dot moves up with the page");

  offset = 0;
  await tick();
  assert.equal(requests, 1);
  assert.equal(shown.at(-1)[0].y, 500, "dot returns when scrolling back");

  await tick(30000);
  assert.equal(requests, 2, "a settled changed page is eventually reanalyzed");
  offset = -9;
  await tick();
  assert.equal(shown.at(-1)[0].y, 410, "tracking continues while Gemini is responding");
  resolveSecond({ captureId: "old", answers: [{ x: 250, y: 777, confidence: 0.9 }] });
  await flush();
  await flush();
  assert.equal(shown.at(-1)[0].y, 410, "an out-of-date Gemini response must not overwrite tracked dots");
  elements.get("stop-study").listeners.click();
  await flush();
});
