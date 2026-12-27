const apiKey = document.querySelector("#api-key");
const model = document.querySelector("#model");
const autoTap = document.querySelector("#auto-tap");
const liveMode = document.querySelector("#live-mode");
const analyze = document.querySelector("#analyze");
const status = document.querySelector("#status");
const answerCard = document.querySelector("#answer-card");
const result = document.querySelector("#result");
const copy = document.querySelector("#copy");
const history = document.querySelector("#history");
const historyList = document.querySelector("#history-list");
let currentAnswer = "";
let lastShownAt = 0;

function setStatus(message = "", kind = "") {
  status.textContent = message;
  status.className = kind;
}

browser.storage.local.get([
  "geminiApiKey",
  "geminiModel",
  "autoTap",
  "liveEnabled",
  "liveLastResult",
  "liveStatus",
  "answerHistory"
]).then(async (saved) => {
  apiKey.value = saved.geminiApiKey || "";
  model.value = saved.geminiModel || model.value || "gemini-2.5-flash";
  autoTap.checked = Boolean(saved.autoTap);
  liveMode.checked = Boolean(saved.liveEnabled);
  renderHistory(Array.isArray(saved.answerHistory) ? saved.answerHistory : []);

  if (saved.liveLastResult?.ok) {
    try {
      await showAnswer(saved.liveLastResult, false);
    } catch (_) {
      /* Old result invalid, ignored */
    }
  }

  if (saved.liveStatus && saved.liveEnabled) {
    setStatus(saved.liveStatus, "ok");
  }
}).catch(() => setStatus("Could not load local settings."));

async function saveSettings() {
  await browser.storage.local.set({
    geminiApiKey: apiKey.value.trim(),
    geminiModel: model.value.trim() || "gemini-3.5-flash",
    autoTap: autoTap.checked
  });
}

function normalizeResult(response) {
  const candidate = response?.result || response?.answer;

  if (candidate && typeof candidate === "object") {
    const letter = String(candidate.letter || "").trim().toUpperCase();
    const rawAnswer = String(candidate.answer || candidate.text || "").trim();
    const answer = rawAnswer
      .replace(new RegExp(`^${letter}[.)]\\s*`, "i"), "")
      .trim();

    if (/^[A-Z]$/.test(letter) && answer) {
      return { letter, answer };
    }
  }

  const legacyText =
    typeof response?.explanation === "string"
      ? response.explanation
      : "";

  const match = legacyText.match(
    /CORRECT ANSWER\s*:\s*([A-Z])\.\s*(.+?)(?:\n|$)/i
  );

  if (match) {
    return {
      letter: match[1].toUpperCase(),
      answer: match[2].trim()
    };
  }

  throw new Error(
    "Gemini did not return a structured response. Reload the extension and try again."
  );
}

async function showAnswer(response, remember = true) {
  const parsed = normalizeResult(response);
  currentAnswer = `${parsed.letter}. ${parsed.answer}`;
  result.textContent = currentAnswer;
  answerCard.hidden = false;

  const answerTime = Number(response?.at || Date.now());

  if (remember && answerTime !== lastShownAt) {
    lastShownAt = answerTime;
    await addHistory(
      response.quiz?.question || "Local question",
      currentAnswer
    );
  }

  return parsed;
}

function renderHistory(items) {
  historyList.replaceChildren();

  if (!items.length) {
    history.hidden = true;
    return;
  }

  history.hidden = false;

  items.slice(0, 5).forEach((item) => {
    const row = document.createElement("div");
    row.className = "history-item";

    const question = document.createElement("div");
    question.className = "history-question";
    question.textContent = item.question || "Local question";

    const answer = document.createElement("div");
    answer.className = "history-answer";
    answer.textContent = item.answer || "";

    row.append(question, answer);
    historyList.append(row);
  });
}

async function addHistory(question, answer) {
  const saved = await browser.storage.local.get("answerHistory");
  const items = Array.isArray(saved.answerHistory)
    ? saved.answerHistory
    : [];

  items.unshift({ question, answer, at: Date.now() });

  await browser.storage.local.set({
    answerHistory: items.slice(0, 5)
  });

  renderHistory(items);
}

document.querySelector("#toggle-key").addEventListener("click", () => {
  apiKey.type = apiKey.type === "password" ? "text" : "password";
});

copy.addEventListener("click", async () => {
  if (!currentAnswer) return;

  try {
    await navigator.clipboard.writeText(currentAnswer);
  } catch (_) {
    const helper = document.createElement("textarea");
    helper.value = currentAnswer;
    document.body.append(helper);
    helper.select();
    document.execCommand("copy");
    helper.remove();
  }

  copy.textContent = "Copied";
  setTimeout(() => {
    copy.textContent = "Copy";
  }, 1200);
});

document.querySelector("#clear-history").addEventListener("click", async () => {
  await browser.storage.local.remove("answerHistory");
  renderHistory([]);
});

analyze.addEventListener("click", async () => {
  setStatus();
  answerCard.hidden = true;
  analyze.disabled = true;
  analyze.textContent = "Analyzing…";

  try {
    await saveSettings();

    const response = await browser.runtime.sendMessage({
      type: "analyze-local-quiz"
    });

    if (!response?.ok) {
      throw new Error(response?.error || "Analysis failed.");
    }

    const parsed = await showAnswer(response);

    if (autoTap.checked) {
      const selected = await browser.runtime.sendMessage({
        type: "select-local-answer",
        letter: parsed.letter
      });

      if (!selected?.ok) {
        setStatus(
          selected?.error || "Could not select the answer.",
          "warn"
        );
      } else {
        setStatus("Answer selected in the demo.", "ok");
      }
    } else {
      setStatus("Answer received from Gemini.", "ok");
    }
  } catch (error) {
    setStatus(error.message || "Could not analyze the question.");
  } finally {
    analyze.disabled = false;
    analyze.textContent = "Analyze current question";
  }
});

liveMode.addEventListener("change", async () => {
  await saveSettings();

  const type = liveMode.checked
    ? "start-live-local"
    : "stop-live-local";

  try {
    const response = await browser.runtime.sendMessage({ type });

    if (!response?.ok) {
      liveMode.checked = false;
      await saveSettings();
      setStatus(response?.error || "Could not change live mode.");
      return;
    }

    setStatus(
      liveMode.checked
        ? "Live mode is enabled."
        : "Live mode is disabled.",
      "ok"
    );
  } catch (error) {
    liveMode.checked = false;
    await saveSettings();
    setStatus(error.message || "Could not change live mode.");
  }
});

browser.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;

  if (changes.liveLastResult?.newValue?.ok) {
    try {
      await showAnswer(changes.liveLastResult.newValue, true);
      setStatus("New question analyzed automatically.", "ok");
    } catch (error) {
      setStatus(
        error.message || "Could not display the live answer."
      );
    }
  }

  if (changes.liveStatus?.newValue && liveMode.checked) {
    setStatus(changes.liveStatus.newValue, "ok");
  }
});