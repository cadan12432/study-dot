import {
  app,
  BrowserWindow,
  desktopCapturer,
  ipcMain,
  screen,
  shell,
  systemPreferences
} from "electron";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type AnalysisSummary,
  type AppSettings,
  type CaptureSummary,
  MINIMUM_CONFIDENCE,
  normalizePreferences,
  parseAnswerDots,
  type Preferences,
  type ScreenSource
} from "./shared/contracts";

interface PersistedSettings {
  preferences?: Partial<Preferences>;
}

interface CapturedImage {
  id: string;
  sourceId: string;
  displayId: string;
  imageBase64: string;
  imageSize: { width: number; height: number };
  createdAt: number;
}

const CAPTURE_TTL_MS = 10 * 60 * 1000;
const captures = new Map<string, CapturedImage>();
const overlays = new Map<string, BrowserWindow>();
let mainWindow: BrowserWindow | undefined;

function settingsPath(): string {
  return path.join(app.getPath("userData"), "settings.json");
}

async function readSettings(): Promise<PersistedSettings> {
  try {
    const file = await readFile(settingsPath(), "utf8");
    const parsed: unknown = JSON.parse(file);
    return parsed && typeof parsed === "object" ? (parsed as PersistedSettings) : {};
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error("Could not read the local settings file.");
  }
}

async function writeSettings(settings: PersistedSettings): Promise<void> {
  const directory = path.dirname(settingsPath());
  const temporaryPath = `${settingsPath()}.${randomUUID()}.tmp`;
  await mkdir(directory, { recursive: true });
  await writeFile(temporaryPath, JSON.stringify(settings), { encoding: "utf8", mode: 0o600 });
  await rename(temporaryPath, settingsPath());
}

async function getAppSettings(): Promise<AppSettings> {
  const settings = await readSettings();
  return {
    preferences: normalizePreferences(settings.preferences)
  };
}

async function savePreferences(nextPreferences: Partial<Preferences>): Promise<Preferences> {
  const settings = await readSettings();
  const preferences = normalizePreferences({ ...normalizePreferences(settings.preferences), ...nextPreferences });
  await writeSettings({ ...settings, preferences });
  return preferences;
}

function thumbnailSize(): { width: number; height: number } {
  const displays = screen.getAllDisplays();
  return {
    width: Math.max(1280, ...displays.map((display) => Math.round(display.size.width * display.scaleFactor))),
    height: Math.max(720, ...displays.map((display) => Math.round(display.size.height * display.scaleFactor)))
  };
}

async function getScreenSources() {
  try {
    return await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: thumbnailSize(),
      fetchWindowIcons: false
    });
  } catch {
    if (process.platform === "darwin") {
      const permission = systemPreferences.getMediaAccessStatus("screen");
      if (permission === "denied" || permission === "restricted" || permission === "not-determined") {
        throw new Error("macOS couldn't access your display. Open Screen Recording Settings, allow Electron or your Terminal app, then quit and restart Study Dot.");
      }
      throw new Error("macOS couldn't list your displays. Check Screen Recording permission for Electron and your Terminal app, then restart Study Dot and try again.");
    }
    throw new Error("Your displays could not be listed. Check your screen-capture permissions and restart Study Dot.");
  }
}

async function listScreenSources(): Promise<ScreenSource[]> {
  const sources = await getScreenSources();
  return sources
    .filter((source) => !source.thumbnail.isEmpty())
    .map((source) => ({
      id: source.id,
      displayId: source.display_id,
      name: source.name,
      thumbnailDataUrl: source.thumbnail.toDataURL()
    }));
}

/** Protected video or a denied capture typically arrives as an all-black image. */
function assertCaptureIsUsable(image: Electron.NativeImage): void {
  if (image.isEmpty()) {
    throw new Error("This display could not be captured. Check screen-capture permission or choose another display.");
  }
  const bitmap = image.toBitmap();
  const sampleStride = Math.max(4, Math.floor(bitmap.length / 16_384 / 4) * 4);
  let totalLuminance = 0;
  let totalSquared = 0;
  let count = 0;

  for (let offset = 0; offset < bitmap.length; offset += sampleStride) {
    const luminance = bitmap[offset]! * 0.2126 + bitmap[offset + 1]! * 0.7152 + bitmap[offset + 2]! * 0.0722;
    totalLuminance += luminance;
    totalSquared += luminance * luminance;
    count += 1;
  }
  const mean = totalLuminance / count;
  const variance = totalSquared / count - mean * mean;
  if (mean < 6 && variance < 9) {
    throw new Error(
      "This capture appears blank or protected. Study Dot will not bypass protected-capture restrictions; choose permitted content instead."
    );
  }
}

function discardExpiredCaptures(): void {
  const expiresBefore = Date.now() - CAPTURE_TTL_MS;
  for (const [id, capture] of captures) {
    if (capture.createdAt < expiresBefore) captures.delete(id);
  }
}

function imageFingerprint(image: Electron.NativeImage): number[] {
  const pixels = image.resize({ width: 128, height: 128, quality: "good" }).toBitmap();
  const values: number[] = [];
  for (let offset = 0; offset < pixels.length; offset += 4) {
    values.push(Math.round((pixels[offset]! + pixels[offset + 1]! + pixels[offset + 2]!) / 3));
  }
  return values;
}

async function captureScreen(sourceId: unknown): Promise<CaptureSummary> {
  if (typeof sourceId !== "string") throw new Error("Choose a display first.");
  const source = (await getScreenSources()).find((item) => item.id === sourceId);
  if (!source) throw new Error("That display is no longer available. Refresh the display list and try again.");
  assertCaptureIsUsable(source.thumbnail);

  const imageSize = source.thumbnail.getSize();
  const captureId = randomUUID();
  const imageBase64 = source.thumbnail.toJPEG(90).toString("base64");
  const capture: CapturedImage = {
    id: captureId,
    sourceId: source.id,
    displayId: source.display_id || String(screen.getPrimaryDisplay().id),
    imageBase64,
    imageSize,
    createdAt: Date.now()
  };
  discardExpiredCaptures();
  captures.set(captureId, capture);

  return {
    captureId,
    sourceId: source.id,
    displayId: capture.displayId,
    previewDataUrl: `data:image/jpeg;base64,${imageBase64}`,
    imageSize,
    fingerprint: imageFingerprint(source.thumbnail)
  };
}

function getCapture(captureId: unknown): CapturedImage {
  discardExpiredCaptures();
  if (typeof captureId !== "string" || !captures.has(captureId)) {
    throw new Error("That capture has expired. Capture the practice page again.");
  }
  return captures.get(captureId)!;
}

async function analyzeCapture(captureId: unknown): Promise<AnalysisSummary> {
  const capture = getCapture(captureId);
  let url: URL;
  try {
    const configuration = JSON.parse(await readFile(path.join(app.getAppPath(), "server-config.json"), "utf8")) as { serverUrl: string };
    url = new URL(configuration.serverUrl);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) {
      throw new Error("The server URL must use HTTPS except on localhost.");
    }
  } catch {
    throw new Error("The analysis server address is missing or invalid. Check server-config.json.");
  }

  let response: Response;
  try {
    response = await fetch(new URL("/analyze", url), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ imageBase64: capture.imageBase64, imageSize: capture.imageSize }),
      signal: AbortSignal.timeout(90_000)
    });
  } catch (error: unknown) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new Error(timedOut
      ? "The analysis server took too long to respond. Try again in a minute."
      : "Could not connect to the analysis server. Check your internet connection and try again.");
  }
  if (response.status === 429) {
    throw new Error("The shared server is busy or has reached its request limit. Please try again later.");
  }
  if (!response.ok) {
    try {
      const body: unknown = await response.json();
      if (body && typeof body === "object" && "providerStatus" in body &&
          typeof body.providerStatus === "number" && Number.isInteger(body.providerStatus) &&
          body.providerStatus >= 400 && body.providerStatus <= 599) {
        throw new Error(`Gemini returned HTTP ${body.providerStatus}.`);
      }
    } catch (error: unknown) {
      if (error instanceof Error && /^Gemini returned HTTP \d+\.$/.test(error.message)) throw error;
    }
    throw new Error(`The analysis server returned HTTP ${response.status}. The request reached the server but was not completed.`);
  }
  try {
    const parsed: unknown = await response.json();
    return { captureId: capture.id, answers: parseAnswerDots(parsed, capture.imageSize) };
  } catch {
    throw new Error("The analysis server returned an invalid response.");
  }
}

function overlayElements(dots: Array<{ x: number; y: number }>, dotSize: number): string {
  return dots
    .map(
      ({ x, y }) =>
        `<span class="dot" aria-hidden="true" style="left:${x.toFixed(2)}px;top:${y.toFixed(2)}px;width:${dotSize}px;height:${dotSize}px"></span>`
    )
    .join("");
}

function overlayHtml(dots: Array<{ x: number; y: number }>, dotSize: number): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}.dot{position:fixed;background:#000;border-radius:50%;transform:translate(-50%,-50%);box-shadow:0 0 1px #fff}</style></head><body>${overlayElements(dots, dotSize)}</body></html>`;
}

async function showOverlay(
  captureId: unknown,
  answers: unknown,
  preferences: unknown
): Promise<{ shownDots: number }> {
  const capture = getCapture(captureId);
  const normalizedPreferences = normalizePreferences(preferences as Partial<Preferences> | undefined);
  const parsedAnswers = parseAnswerDots({ answers }, capture.imageSize).filter(
    (answer) => answer.confidence >= MINIMUM_CONFIDENCE
  );
  const display =
    screen.getAllDisplays().find((item) => String(item.id) === capture.displayId) ?? screen.getPrimaryDisplay();
  const dots = parsedAnswers.map((answer) => ({
    x: (answer.x / capture.imageSize.width) * display.bounds.width,
    y: (answer.y / capture.imageSize.height) * display.bounds.height
  }));

  const existing = overlays.get(String(display.id));
  if (existing && !existing.isDestroyed()) {
    await existing.webContents.executeJavaScript(
      `document.body.innerHTML = ${JSON.stringify(overlayElements(dots, normalizedPreferences.dotSize))}`
    );
    return { shownDots: dots.length };
  }
  const overlay = new BrowserWindow({
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  overlays.set(String(display.id), overlay);
  overlay.setAlwaysOnTop(true, "floating");
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.on("closed", () => overlays.delete(String(display.id)));
  await overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(overlayHtml(dots, normalizedPreferences.dotSize))}`);
  return { shownDots: dots.length };
}

function hideOverlays(): void {
  for (const overlay of overlays.values()) overlay.close();
  overlays.clear();
}

function registerIpc(): void {
  ipcMain.handle("settings:get", getAppSettings);
  ipcMain.handle("settings:save-preferences", (_event, preferences) => savePreferences(preferences));
  ipcMain.handle("screen:list", listScreenSources);
  ipcMain.handle("screen:open-settings", async () => {
    if (process.platform !== "darwin") return;
    await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
  });
  ipcMain.handle("screen:capture", (_event, sourceId) => captureScreen(sourceId));
  ipcMain.handle("screen:release", (_event, captureId) => {
    if (typeof captureId === "string") captures.delete(captureId);
  });
  ipcMain.handle("analysis:run", (_event, captureId) => analyzeCapture(captureId));
  ipcMain.handle("overlay:show", (_event, captureId, answers, preferences) =>
    showOverlay(captureId, answers, preferences)
  );
  ipcMain.handle("overlay:hide", hideOverlays);
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 780,
    minWidth: 860,
    minHeight: 640,
    backgroundColor: "#0d1117",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());
  void mainWindow.loadFile(path.join(__dirname, "renderer", "index.html"));
}

app.whenReady().then(() => {
  registerIpc();
  createMainWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on("window-all-closed", () => {
  hideOverlays();
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", hideOverlays);
