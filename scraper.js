async function getActiveLocalTab() {
  const [tab] = await browser.tabs.query({
    active: true,
    currentWindow: true
  });

  if (!tab?.id) {
    throw new Error("I could not find the active tab.");
  }

  return tab;
}

async function extractQuiz(tabId) {
  const [quiz] = await browser.tabs.executeScript(tabId, {
    code: `(() => {
      const clean = (value) =>
        String(value || '').replace(/\\\\s+/g, ' ').trim();

      const textOf = (node) =>
        clean(node?.innerText || node?.textContent || '');

      const visible = (node) => {
        if (!node || node.hidden) return false;

        const style = getComputedStyle(node);

        return (
          style.display !== 'none' &&
          style.visibility !== 'hidden' &&
          !node.closest('[aria-hidden="true"]')
        );
      };

      // Kahoot AI
      const demoRoot = document.querySelector('[data-quiz-root]');

      if (demoRoot) {
        const question = textOf(
          demoRoot.querySelector('[data-quiz-question]')
        );

        const answerNodes = [
          ...demoRoot.querySelectorAll('[data-quiz-option]')
        ].filter(visible);

        const options = answerNodes
          .map((node) =>
            textOf(node.querySelector('[data-option-text]')) ||
            textOf(node)
          )
          .filter(Boolean);

        const selectedNode = answerNodes.find(
          (node) => node.getAttribute('data-selected') === 'true'
        );

        const selected = selectedNode
          ? textOf(
              selectedNode.querySelector('[data-option-text]')
            ) || textOf(selectedNode)
          : null;

        if (!question || options.length < 2) {
          throw new Error(
            'The question or answer choices could not be found in the demo.'
          );
        }

        return {
          question,
          options,
          selected,
          source: 'local-demo'
        };
      }

      // Kahoot quiz
      const roots = [
        ...document.querySelectorAll(
          'form[class*="extensive-game-block__Container"], form, main'
        )
      ];

      const root = roots.find((candidate) => {
        const title = candidate.querySelector(
          '[data-functional-selector="block-title"]'
        );

        const answers = [
          ...candidate.querySelectorAll(
            'button[data-functional-selector^="answer-"]'
          )
        ].filter(visible);

        return visible(candidate) && title && answers.length >= 2;
      });

      if (!root) {
        throw new Error(
          'I could not find the question and answer choices on the active page.'
        );
      }

      const question = textOf(
        root.querySelector('[data-functional-selector="block-title"]')
      );

      const answerNodes = [
        ...root.querySelectorAll(
          'button[data-functional-selector^="answer-"]'
        )
      ]
        .filter(visible)
        .sort((a, b) => {
          const indexA = Number(
            a
              .getAttribute('data-functional-selector')
              .split('-')
              .pop()
          );

          const indexB = Number(
            b
              .getAttribute('data-functional-selector')
              .split('-')
              .pop()
          );

          return indexA - indexB;
        });

      const options = answerNodes
        .map((node) => {
          const answerText = node.querySelector(
            '[data-functional-selector^="question-choice-text-"]'
          );

          return textOf(answerText) || textOf(node);
        })
        .filter(Boolean);

      const selectedNode = answerNodes.find(
        (node) =>
          node.getAttribute('aria-pressed') === 'true' ||
          node.getAttribute('aria-selected') === 'true' ||
          node.getAttribute('data-selected') === 'true'
      );

      const selected = selectedNode
        ? textOf(
            selectedNode.querySelector(
              '[data-functional-selector^="question-choice-text-"]'
            )
          ) || textOf(selectedNode)
        : null;

      if (!question) {
        throw new Error('The question title could not be found.');
      }

      if (options.length < 2) {
        throw new Error('The answer choices could not be found.');
      }

      return {
        question,
        options,
        selected,
        source: 'local-kahoot-html-snapshot'
      };
    })()`
  });

  return quiz;
}

function buildPrompt(quiz) {
  const choices = quiz.options
    .map(
      (option, index) =>
        `${String.fromCharCode(65 + index)}. ${option}`
    )
    .join("\n");

  return [
    "You are a tutor for a local quiz simulation used for educational purposes.",
    "Analyze the question and the choices below. Respond in English.",
    "Choose the correct answer only from the choices provided.",
    "The letter represents the position of the choice in the list: A, B, C, D.",
    "Do not confuse the choice letter with the answer text.",
    "The answer field must contain the exact text of the selected choice.",
    "Respond exclusively as valid JSON, without markdown, in the following format:",
    '{"letter":"A","answer":"choice text","explanation":"short reasoning"}',
    "If the question is ambiguous or there is not enough information, mention the uncertainty in explanation.",
    `Question: ${quiz.question}`,
    `Choices:\n${choices}`,
    quiz.selected
      ? `Choice currently selected in the simulation: ${quiz.selected}`
      : "No choice selected yet."
  ].join("\n\n");
}

async function askGemini(prompt) {
  const saved = await browser.storage.local.get([
    "geminiApiKey",
    "geminiModel"
  ]);

  const apiKey = (saved.geminiApiKey || "").trim();

  if (!apiKey) {
    throw new Error("Enter the Gemini API key in the popup.");
  }

  const model = encodeURIComponent(
    (saved.geminiModel || "gemini-3.5-flash-lite").trim()
  );

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }]
          }
        ],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 700,
          responseMimeType: "application/json"
        }
      })
    }
  );

  const data = await response.json();

  if (!response.ok) {
    throw new Error(
      data?.error?.message ||
        `Gemini responded with HTTP ${response.status}.`
    );
  }

  const text = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("")
    .trim();

  if (!text) {
    throw new Error("Gemini did not return a response.");
  }

  const cleaned = text
    .replace(/^```json\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  let parsed;

  try {
    parsed = JSON.parse(cleaned);
  } catch (_) {
    throw new Error("Gemini did not return valid JSON.");
  }

  const letter = String(parsed.letter || "")
    .trim()
    .toUpperCase();

  const answer = String(parsed.answer || "").trim();
  const explanation = String(parsed.explanation || "").trim();

  if (!/^[A-Z]$/.test(letter) || !answer) {
    throw new Error("The Gemini response is incomplete.");
  }

  return {
    letter,
    answer,
    explanation
  };
}

async function scrapeAndSendToGemini(tabId, existingQuiz = null) {
  const quiz = existingQuiz || await extractQuiz(tabId);
  const prompt = buildPrompt(quiz);
  const result = await askGemini(prompt);

  return {
    ok: true,
    quiz,
    prompt,
    result,
    at: Date.now()
  };
}

async function selectLocalAnswer(tabId, letter) {
  const index =
    String(letter || "").trim().toUpperCase().charCodeAt(0) - 65;

  if (index < 0 || index > 5) {
    throw new Error("The answer letter is invalid.");
  }

  const [clicked] = await browser.tabs.executeScript(tabId, {
    code: `(() => {
      const option = document.querySelector(
        '[data-quiz-option][data-index="${index}"]'
      );

      if (!option) return false;

      option.click();
      return true;
    })()`
  });

  if (!clicked) {
    throw new Error("The choice could not be found on the demo page.");
  }
}

let liveMonitor = null;

browser.storage.local.set({
  liveEnabled: false,
  liveStatus: "Live mode is disabled."
});

function stopLiveMonitor() {
  if (liveMonitor?.timerId) {
    clearInterval(liveMonitor.timerId);
  }

  liveMonitor = null;
}

async function processLiveQuestion() {
  const monitor = liveMonitor;

  if (!monitor || monitor.inFlight) {
    return;
  }

  monitor.inFlight = true;

  try {
    const quiz = await extractQuiz(monitor.tabId);

    const signature = JSON.stringify({
      question: quiz.question,
      options: quiz.options
    });

    if (signature === monitor.signature) {
      return;
    }

    const payload = await scrapeAndSendToGemini(
      monitor.tabId,
      quiz
    );

    if (liveMonitor !== monitor) {
      return;
    }

    // Check whether the question changed in the meantime
    const latestQuiz = await extractQuiz(monitor.tabId);

    const latestSignature = JSON.stringify({
      question: latestQuiz.question,
      options: latestQuiz.options
    });

    if (latestSignature !== signature) {
      return;
    }

    monitor.signature = signature;

    await browser.storage.local.set({
      liveLastResult: payload,
      liveStatus: "New answer received from Gemini."
    });

    const saved = await browser.storage.local.get("autoTap");

    if (saved.autoTap) {
      try {
        await selectLocalAnswer(
          monitor.tabId,
          payload.result.letter
        );

        await browser.storage.local.set({
          liveStatus: "Answer received and selected in the demo."
        });
      } catch (error) {
        await browser.storage.local.set({
          liveStatus:
            error.message ||
            "I could not select the choice."
        });
      }
    }
  } catch (error) {
    if (liveMonitor === monitor) {
      await browser.storage.local.set({
        liveStatus:
          error.message ||
          "Waiting for the next question..."
      });
    }
  } finally {
    if (liveMonitor === monitor) {
      monitor.inFlight = false;
    }
  }
}

async function startLiveMonitor() {
  const tab = await getActiveLocalTab();

  stopLiveMonitor();

  liveMonitor = {
    tabId: tab.id,
    timerId: null,
    signature: null,
    inFlight: false
  };

  await browser.storage.local.set({
    liveEnabled: true,
    liveStatus: "Live mode is enabled."
  });

  await processLiveQuestion();

  if (liveMonitor) {
    liveMonitor.timerId = setInterval(
      processLiveQuestion,
      800
    );
  }

  return {
    ok: true
  };
}

browser.runtime.onMessage.addListener(async (message) => {
  if (message?.type === "analyze-local-quiz") {
    try {
      const tab = await getActiveLocalTab();

      const payload = await scrapeAndSendToGemini(tab.id);

      await browser.storage.local.set({
        liveLastResult: payload,
        liveStatus: "The question was sent to Gemini."
      });

      console.log(
        "[Kahoot AI] extracted data:",
        payload.quiz
      );

      console.log(
        "[Kahoot AI] Gemini response:",
        payload.result
      );

      return payload;
    } catch (error) {
      console.error(
        "[Kahoot AI] analysis failed:",
        error
      );

      return {
        ok: false,
        error: error.message || "Analysis failed."
      };
    }
  }

  if (message?.type === "select-local-answer") {
    try {
      const letter = String(message.letter || "")
        .trim()
        .toUpperCase();

      const tab = await getActiveLocalTab();

      await selectLocalAnswer(tab.id, letter);

      return {
        ok: true
      };
    } catch (error) {
      return {
        ok: false,
        error:
          error.message ||
          "I could not select the choice."
      };
    }
  }

  if (message?.type === "start-live-local") {
    try {
      return await startLiveMonitor();
    } catch (error) {
      stopLiveMonitor();

      await browser.storage.local.set({
        liveEnabled: false,
        liveStatus:
          error.message ||
          "I could not start live mode."
      });

      return {
        ok: false,
        error:
          error.message ||
          "I could not start live mode."
      };
    }
  }

  if (message?.type === "stop-live-local") {
    stopLiveMonitor();

    await browser.storage.local.set({
      liveEnabled: false,
      liveStatus: "Live mode is disabled."
    });

    return {
      ok: true
    };
  }

  return undefined;
});