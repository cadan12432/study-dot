const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = {};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../dist/renderer/scroll-tracker.js"), "utf8"), context);

function page(offset = 0) {
  const pixels = Array(128 * 128).fill(248);
  // A fixed browser header plus content that moves with the page.
  for (let y = 0; y < 18; y++) for (let x = 0; x < 128; x++) pixels[y * 128 + x] = 100;
  for (let i = 0; i < 17; i++) {
    const y = 26 + i * 5 + offset;
    if (y < 19 || y >= 120) continue;
    for (let x = 22; x < 105 - (i * 13) % 37; x++) {
      if ((x + i) % 6 !== 0) pixels[y * 128 + x] = 30 + (i * 7) % 80;
    }
  }
  return pixels;
}

test("tracks up and down page movement while browser header stays still", () => {
  assert.equal(context.estimateVerticalScroll(page(0), page(-9)), -9 / 128);
  assert.equal(context.estimateVerticalScroll(page(-9), page(0)), 9 / 128);
});

test("does not invent motion for unchanged or unrelated pages", () => {
  assert.equal(context.estimateVerticalScroll(page(0), page(0)), undefined);
  assert.equal(context.estimateVerticalScroll(page(0), Array(128 * 128).fill(15)), undefined);
});
