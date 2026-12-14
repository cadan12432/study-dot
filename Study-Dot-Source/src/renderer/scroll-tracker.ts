/** Tracks vertical screen translation using only low-resolution local thumbnails. */
function estimateVerticalScroll(previous: number[], current: number[]): number | undefined {
  const width = 128;
  const height = 128;
  if (previous.length !== width * height || current.length !== width * height) return undefined;

  function difference(offset: number): number {
    let total = 0;
    let count = 0;
    // Stay inside the central content area to reduce influence from fixed browser chrome.
    for (let y = 24; y < 104; y += 2) {
      const targetY = y + offset;
      if (targetY < 8 || targetY >= 120) continue;
      for (let x = 16; x < 112; x += 2) {
        total += Math.abs(previous[y * width + x]! - current[targetY * width + x]!);
        count += 1;
      }
    }
    return count ? total / count : Infinity;
  }

  const stationary = difference(0);
  if (stationary < 1.25) return undefined;
  let bestOffset = 0;
  let bestScore = stationary;
  const scores: Array<{ offset: number; score: number }> = [];
  for (let offset = -40; offset <= 40; offset++) {
    if (offset === 0) continue;
    const score = difference(offset);
    scores.push({ offset, score });
    if (score < bestScore) {
      bestScore = score;
      bestOffset = offset;
    }
  }
  // Large unrelated changes should never drag dots to arbitrary positions.
  if (bestOffset === 0 || bestScore > 8 || bestScore > stationary * 0.6) return undefined;
  const competing = Math.min(...scores.filter((item) => Math.abs(item.offset - bestOffset) > 2).map((item) => item.score));
  if (competing - bestScore < Math.max(0.3, stationary * 0.05)) return undefined;
  return bestOffset / height;
}
