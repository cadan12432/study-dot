type AnalysisSummary = import("../shared/contracts").AnalysisSummary;
type AppSettings = import("../shared/contracts").AppSettings;
type CaptureSummary = import("../shared/contracts").CaptureSummary;
type Preferences = import("../shared/contracts").Preferences;
type ScreenSource = import("../shared/contracts").ScreenSource;
type AnswerDot = import("../shared/contracts").AnswerDot;

const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing page element: ${id}`);
  return found as T;
};

const dotSizeInput = element<HTMLInputElement>("dot-size");
const dotSizeValue = element<HTMLOutputElement>("dot-size-value");
const refreshButton = element<HTMLButtonElement>("refresh-screens");
const screenSettingsButton = element<HTMLButtonElement>("open-screen-settings");
const screens = element<HTMLDivElement>("screens");
const startButton = element<HTMLButtonElement>("start-study");
const stopButton = element<HTMLButtonElement>("stop-study");
const preview = element<HTMLImageElement>("preview");
const answersList = element<HTMLOListElement>("answers");
const statusMessage = element<HTMLParagraphElement>("status");

const state: {
  settings: AppSettings | undefined;
  sources: ScreenSource[];
  selectedSourceId: string | undefined;
  capture: CaptureSummary | undefined;
  analysis: AnalysisSummary | undefined;
  running: boolean;
  generation: number;
} = {
  settings: undefined,
  sources: [],
  selectedSourceId: undefined,
  capture: undefined,
  analysis: undefined,
  running: false,
  generation: 0
};

function setStatus(message: string, isError = false): void {
  statusMessage.textContent = message;
  statusMessage.classList.toggle("error", isError);
}

function currentPreferences(): Preferences {
  if (!state.settings) throw new Error("Settings are not loaded yet.");
  return state.settings.preferences;
}

function updateControlState(): void {
  startButton.disabled = !state.selectedSourceId || state.running;
  stopButton.disabled = !state.running;
  refreshButton.disabled = state.running;
}

function renderSettings(): void {
  const settings = state.settings;
  if (!settings) return;
  dotSizeInput.value = String(settings.preferences.dotSize);
  dotSizeValue.value = `${settings.preferences.dotSize} px`;
  updateControlState();
}

function renderSources(): void {
  screens.replaceChildren();
  if (state.sources.length === 0) {
    const empty = document.createElement("p");
    empty.className = "small";
    empty.textContent = "No capturable displays were returned. Check system screen-recording permission and refresh.";
    screens.append(empty);
  }
  for (const source of state.sources) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "screen";
    button.disabled = state.running;
    button.setAttribute("aria-pressed", String(source.id === state.selectedSourceId));
    button.title = source.name;
    const image = document.createElement("img");
    image.src = source.thumbnailDataUrl;
    image.alt = `Preview of ${source.name}`;
    const caption = document.createElement("span");
    caption.textContent = source.name;
    button.append(image, caption);
    button.addEventListener("click", () => {
      state.selectedSourceId = source.id;
      renderSources();
      updateControlState();
      setStatus(`Selected ${source.name}. Capture when the permitted practice page is visible.`);
    });
    screens.append(button);
  }
}

function renderAnalysis(): void {
  answersList.replaceChildren();
  const answers = state.analysis?.answers ?? [];
  if (answers.length === 0) {
    answersList.classList.add("hidden");
    return;
  }
  for (const answer of answers) {
    const item = document.createElement("li");
    const label = answer.optionLabel ? `option ${answer.optionLabel}` : "an option";
    const question = answer.questionNumber ? `Question ${answer.questionNumber}` : "Question";
    item.textContent = `${question}: ${label}`;
    answersList.append(item);
  }
  answersList.classList.remove("hidden");
}

async function refreshScreens(): Promise<void> {
  setStatus("Looking for capturable displays…");
  state.sources = await window.studyAssistant.listScreens();
  if (!state.sources.some((source) => source.id === state.selectedSourceId)) {
    state.selectedSourceId = state.sources[0]?.id;
  }
  renderSources();
  updateControlState();
  setStatus(state.sources.length ? "Choose the display containing your practice page." : "No displays were available.", !state.sources.length);
}

async function savePreferences(): Promise<void> {
  const preferences = await window.studyAssistant.savePreferences({
    dotSize: Number(dotSizeInput.value)
  });
  if (state.settings) state.settings.preferences = preferences;
  renderSettings();
  if (state.running && state.capture && state.analysis) {
    await window.studyAssistant.showOverlay(state.capture.captureId, state.analysis.answers, preferences);
  }
}

async function handle(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Something went wrong. Please try again.";
    setStatus(message.replace(/^Error invoking remote method '[^']+': Error: /, ""), true);
  }
}

dotSizeInput.addEventListener("input", () => {
  dotSizeValue.value = dotSizeInput.value;
  dotSizeValue.textContent = `${dotSizeInput.value} px`;
});
dotSizeInput.addEventListener("change", () => void handle(savePreferences));

refreshButton.addEventListener("click", () => void handle(refreshScreens));
screenSettingsButton.addEventListener("click", () => void handle(() => window.studyAssistant.openScreenSettings()));
const CHECK_INTERVAL_MS = 1000;
const MIN_REQUEST_GAP_MS = 30000;
let lastRequestAt = 0;

function changed(a: number[] | undefined, b: number[]): boolean {
  if (!a || a.length !== b.length || b.length === 0) return true;
  const total = b.reduce((sum, value, index) => sum + Math.abs(value - a[index]!), 0);
  return total / b.length > 1.25;
}

async function stopStudy(message = "Study mode is off.", isError = false): Promise<void> {
  state.running = false;
  state.generation += 1;
  const previousCapture = state.capture;
  state.capture = undefined;
  state.analysis = undefined;
  preview.classList.add("hidden");
  renderAnalysis();
  updateControlState();
  renderSources();
  setStatus(message, isError);
  await window.studyAssistant.hideOverlay();
  if (previousCapture) await window.studyAssistant.releaseCapture(previousCapture.captureId);
}

async function runStudy(generation: number, sourceId: string): Promise<void> {
  let previousSample: number[] | undefined;
  let previousSize: { width: number; height: number } | undefined;
  let pageRevision = 0;
  let needsAnalysis = true;
  let analysisPending = false;

  function mergeAnswers(oldAnswers: AnswerDot[], newAnswers: AnswerDot[], imageHeight: number): AnswerDot[] {
    const merged = oldAnswers.slice();
    for (const answer of newAnswers) {
      const existing = merged.findIndex((item) =>
        (item.questionNumber !== undefined && item.questionNumber === answer.questionNumber) ||
        (Math.abs(item.y - answer.y) < imageHeight * 0.025 && Math.abs(item.x - answer.x) < 40)
      );
      if (existing >= 0) merged[existing] = answer;
      else merged.push(answer);
    }
    return merged.slice(-200);
  }

  async function analyzeWhenReady(capture: CaptureSummary, revision: number): Promise<void> {
    analysisPending = true;
    lastRequestAt = Date.now();
    try {
      const analysis = await window.studyAssistant.analyzeCapture(capture.captureId);
      if (!state.running || generation !== state.generation || revision !== pageRevision) return;
      const currentCapture = state.capture ?? capture;
      const answers = mergeAnswers(state.analysis?.answers ?? [], analysis.answers, currentCapture.imageSize.height);
      state.capture = currentCapture;
      state.analysis = { captureId: currentCapture.captureId, answers };
      needsAnalysis = false;
      preview.src = currentCapture.previewDataUrl;
      preview.classList.remove("hidden");
      renderAnalysis();
      const result = await window.studyAssistant.showOverlay(currentCapture.captureId, answers, currentPreferences());
      if (!state.running || generation !== state.generation) {
        await window.studyAssistant.hideOverlay();
        return;
      }
      setStatus(result.shownDots
        ? `Study mode is on. Showing ${result.shownDots} answer dot${result.shownDots === 1 ? "" : "s"}.`
        : "Study mode is on. No answers met the confidence threshold on this page.");
    } catch (error: unknown) {
      if (state.running && generation === state.generation) {
        const message = error instanceof Error ? error.message : "Study mode could not continue.";
        await stopStudy(message.replace(/^Error invoking remote method '[^']+': Error: /, ""), true);
      }
    } finally {
      analysisPending = false;
      if (state.capture?.captureId !== capture.captureId) {
        await window.studyAssistant.releaseCapture(capture.captureId);
      }
    }
  }

  while (state.running && generation === state.generation) {
    let sample: CaptureSummary | undefined;
    let keptCapture = false;
    let heldForAnalysis = false;
    try {
      sample = await window.studyAssistant.captureScreen(sourceId);
      if (!state.running || generation !== state.generation) break;
      const moving = previousSample !== undefined && changed(previousSample, sample.fingerprint);
      const dimensionsChanged = previousSize !== undefined &&
        (previousSize.width !== sample.imageSize.width || previousSize.height !== sample.imageSize.height);

      if (moving || dimensionsChanged) {
        pageRevision += 1;
        needsAnalysis = true;
        const scroll = !dimensionsChanged && previousSample
          ? estimateVerticalScroll(previousSample, sample.fingerprint)
          : undefined;
        if (state.analysis && scroll !== undefined) {
          const oldCapture = state.capture;
          state.analysis.answers = state.analysis.answers.map((answer) => ({
            ...answer,
            y: answer.y + scroll * sample!.imageSize.height
          }));
          state.capture = sample;
          keptCapture = true;
          await window.studyAssistant.showOverlay(sample.captureId, state.analysis.answers, currentPreferences());
          if (oldCapture) await window.studyAssistant.releaseCapture(oldCapture.captureId);
          setStatus("Tracking answers as the page scrolls…");
        } else if (state.capture || state.analysis) {
          const oldCapture = state.capture;
          state.capture = undefined;
          state.analysis = undefined;
          await window.studyAssistant.hideOverlay();
          if (oldCapture) await window.studyAssistant.releaseCapture(oldCapture.captureId);
          renderAnalysis();
          setStatus("The page changed. Waiting to locate answers again…");
        }
      } else if (state.analysis && state.capture) {
        const oldCapture = state.capture;
        state.capture = sample;
        keptCapture = true;
        await window.studyAssistant.releaseCapture(oldCapture.captureId);
      }
      // Keep the last tracked reference through tiny changes so slow scrolling
      // accumulates instead of being lost between successive samples.
      if (moving || dimensionsChanged || !previousSample) previousSample = sample.fingerprint;
      previousSize = sample.imageSize;

      if (!moving && !dimensionsChanged && needsAnalysis && !analysisPending && Date.now() - lastRequestAt >= MIN_REQUEST_GAP_MS) {
        setStatus("Analyzing the current practice page…");
        heldForAnalysis = true;
        void analyzeWhenReady(sample, pageRevision);
      }
    } catch (error: unknown) {
      if (state.running && generation === state.generation) {
        const message = error instanceof Error ? error.message : "Study mode could not continue.";
        await stopStudy(message.replace(/^Error invoking remote method '[^']+': Error: /, ""), true);
      }
      break;
    } finally {
      if (sample && !keptCapture && !heldForAnalysis) await window.studyAssistant.releaseCapture(sample.captureId);
    }
    if (state.running && generation === state.generation) {
      await new Promise((resolve) => setTimeout(resolve, CHECK_INTERVAL_MS));
    }
  }
}

startButton.addEventListener("click", () => {
  if (!state.selectedSourceId || state.running) return;
  state.running = true;
  state.generation += 1;
  updateControlState();
  renderSources();
  setStatus("Study mode is on. Checking the selected display…");
  void runStudy(state.generation, state.selectedSourceId);
});

stopButton.addEventListener("click", () => void handle(() => stopStudy()));

void handle(async () => {
  screenSettingsButton.classList.toggle("hidden", window.studyAssistant.platform !== "darwin");
  state.settings = await window.studyAssistant.getSettings();
  renderSettings();
  await refreshScreens();
});
