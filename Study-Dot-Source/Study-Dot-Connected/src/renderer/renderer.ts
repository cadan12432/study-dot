type AnalysisSummary = import("../shared/contracts").AnalysisSummary;
type AppSettings = import("../shared/contracts").AppSettings;
type CaptureSummary = import("../shared/contracts").CaptureSummary;
type Preferences = import("../shared/contracts").Preferences;
type ScreenSource = import("../shared/contracts").ScreenSource;

const element = <T extends HTMLElement>(id: string): T => {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing page element: ${id}`);
  return found as T;
};

const confidenceInput = element<HTMLInputElement>("confidence");
const confidenceValue = element<HTMLOutputElement>("confidence-value");
const dotSizeInput = element<HTMLInputElement>("dot-size");
const dotSizeValue = element<HTMLOutputElement>("dot-size-value");
const refreshButton = element<HTMLButtonElement>("refresh-screens");
const screens = element<HTMLDivElement>("screens");
const captureButton = element<HTMLButtonElement>("capture");
const analyzeButton = element<HTMLButtonElement>("analyze");
const showOverlayButton = element<HTMLButtonElement>("show-overlay");
const hideOverlayButton = element<HTMLButtonElement>("hide-overlay");
const preview = element<HTMLImageElement>("preview");
const answersList = element<HTMLOListElement>("answers");
const statusMessage = element<HTMLParagraphElement>("status");

const state: {
  settings: AppSettings | undefined;
  sources: ScreenSource[];
  selectedSourceId: string | undefined;
  capture: CaptureSummary | undefined;
  analysis: AnalysisSummary | undefined;
} = {
  settings: undefined,
  sources: [],
  selectedSourceId: undefined,
  capture: undefined,
  analysis: undefined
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
  captureButton.disabled = !state.selectedSourceId;
  analyzeButton.disabled = !state.capture;
  showOverlayButton.disabled = !state.capture || !state.analysis || state.analysis.answers.length === 0;
}

function renderSettings(): void {
  const settings = state.settings;
  if (!settings) return;
  confidenceInput.value = String(settings.preferences.confidenceThreshold);
  confidenceValue.value = String(settings.preferences.confidenceThreshold);
  confidenceValue.textContent = String(settings.preferences.confidenceThreshold);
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
    item.textContent = `${question}: ${label} — ${Math.round(answer.confidence * 100)}% model confidence`;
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
    confidenceThreshold: Number(confidenceInput.value),
    dotSize: Number(dotSizeInput.value)
  });
  if (state.settings) state.settings.preferences = preferences;
  renderSettings();
}

async function handle(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error: unknown) {
    setStatus(error instanceof Error ? error.message : "Something went wrong. Please try again.", true);
  }
}

confidenceInput.addEventListener("input", () => {
  confidenceValue.value = confidenceInput.value;
  confidenceValue.textContent = confidenceInput.value;
});
dotSizeInput.addEventListener("input", () => {
  dotSizeValue.value = dotSizeInput.value;
  dotSizeValue.textContent = `${dotSizeInput.value} px`;
});
confidenceInput.addEventListener("change", () => void handle(savePreferences));
dotSizeInput.addEventListener("change", () => void handle(savePreferences));

refreshButton.addEventListener("click", () => void handle(refreshScreens));
captureButton.addEventListener("click", () => {
  void handle(async () => {
    if (!state.selectedSourceId) throw new Error("Choose a display first.");
    setStatus("Capturing the selected display…");
    state.capture = await window.studyAssistant.captureScreen(state.selectedSourceId);
    state.analysis = undefined;
    preview.src = state.capture.previewDataUrl;
    preview.classList.remove("hidden");
    renderAnalysis();
    updateControlState();
    setStatus("Capture ready. Select “Locate answer dots” when you are ready to send this permitted image to Gemini.");
  });
});

analyzeButton.addEventListener("click", () => {
  void handle(async () => {
    if (!state.capture) throw new Error("Capture a practice page first.");
    setStatus("Sending the captured image to Gemini for coordinate analysis…");
    state.analysis = await window.studyAssistant.analyzeCapture(state.capture.captureId);
    renderAnalysis();
    updateControlState();
    const eligible = state.analysis.answers.filter(
      (answer) => answer.confidence >= currentPreferences().confidenceThreshold
    ).length;
    setStatus(
      state.analysis.answers.length
        ? `Gemini returned ${state.analysis.answers.length} candidate dots; ${eligible} meet your current threshold.`
        : "Gemini returned no valid answer coordinates. Try a clearer permitted practice page."
    );
  });
});

showOverlayButton.addEventListener("click", () => {
  void handle(async () => {
    if (!state.capture || !state.analysis) throw new Error("Capture and analyze a page first.");
    const result = await window.studyAssistant.showOverlay(
      state.capture.captureId,
      state.analysis.answers,
      currentPreferences()
    );
    setStatus(
      result.shownDots
        ? `Showing ${result.shownDots} click-through dot${result.shownDots === 1 ? "" : "s"} on the captured display. Use Hide overlay to remove them.`
        : "No dots met the current confidence threshold."
    );
  });
});

hideOverlayButton.addEventListener("click", () => {
  void handle(async () => {
    await window.studyAssistant.hideOverlay();
    setStatus("Overlay hidden.");
  });
});

void handle(async () => {
  state.settings = await window.studyAssistant.getSettings();
  renderSettings();
  await refreshScreens();
});
