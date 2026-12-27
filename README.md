# KAI – Kahoot AI

**KAI (Kahoot AI)** is a Firefox browser extension that extracts the current quiz question and answer choices from a page, sends them to Google Gemini, and returns the suggested correct answer. It supports a local demo page and real Kahoot-style quiz UIs, with continuous “live” monitoring.

> **Educational / study-aid use only.** This tool is intended for local practice and learning. Using it to cheat on live competitive quizzes may violate platform terms of service.

---

## Features

- **Question extraction** from:
  - Local demo pages marked with `[data-quiz-root]`
  - Kahoot-style layouts (forms with `data-functional-selector="block-title"` and answer buttons)
- **Gemini integration** – sends a structured prompt and expects a JSON response with letter, answer text, and short explanation
- **Popup UI** – API key, model name, AutoTap, Live Mode, answer display, and short history
- **AutoTap** – automatically clicks the suggested answer on the page (demo)
- **Live Mode** – polls the active tab every ~800 ms, detects question changes, and requests a new answer
- **Local storage** – API key, model, settings, and last answers stored in `browser.storage.local`
- **Firefox-focused** – Manifest V2 with Gecko-specific settings

---

## Project structure

| File | Role |
|------|------|
| `manifest.json` | Extension manifest (name, permissions, background script, popup, icons) |
| `popup.html` | Popup UI (settings, Analyze button, answer card, history) |
| `popup.css` | Styles (light theme variant; popup also embeds its own dark styles) |
| `popup.js` | Popup logic: settings, messaging, answer display, history |
| `scraper.js` | Background script: extract quiz, call Gemini, live monitor, answer selection |
| `README.md` | This documentation |
| `logo/` | Extension icons (48px, 96px) |

---

## How it works

1. User opens a supported quiz page (local demo or Kahoot-style).
2. From the popup, user enters a Gemini API key and optionally enables **AutoTap** / **Live Mode**.
3. **Analyze** (or Live Mode) triggers extraction of:
   - Question text  
   - List of answer options (A, B, C, D…)  
   - Currently selected option (if any)
4. A prompt is built and sent to the Gemini API (`generateContent`).
5. The model must reply with valid JSON:
   ```json
   {
     "letter": "A",
     "answer": "exact choice text",
     "explanation": "short reasoning"
   }
   ```
6. The answer is shown in the popup. If AutoTap is on, the corresponding option is clicked on the page.
7. In Live Mode the background script keeps watching the tab and repeats the flow when the question changes.

---

## Installation (temporary / development)

1. Open Firefox and go to:  
   `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on…**
3. Select the project’s `manifest.json`
4. (Optional) If you use a local `file://` demo page, enable **Allow access to file URLs** for the extension on its management page
5. Open the quiz page, click the extension icon, paste your Gemini API key, and press **Analyze**

The extension is temporary: it is removed when Firefox is closed unless you reload it again from `about:debugging`.

---

## Usage

### One-shot analysis

1. Open a supported quiz page.
2. Open the KAI popup.
3. Enter your **API Key** (from [Google AI Studio](https://aistudio.google.com)).
4. Optionally change the **Model** (default is set in the UI/code).
5. Click **Analyze**.
6. The suggested answer appears in the “CORECT RESPONSE” card. You can copy it.


### Live Mode

- Check **Live Mode**.
- The background script starts polling the active tab (~every 800 ms).
- When a new question is detected, it automatically calls Gemini and updates the popup (and can AutoTap if enabled).
- Uncheck the box (or close the relevant tab) to stop.

### History

- The last few answers are kept in local storage and shown under **Last responses**.
- Use **Clear** to remove them.



## Configuration & storage

Stored in `browser.storage.local`:

| Key | Purpose |
|-----|---------|
| `geminiApiKey` | Gemini API key |
| `geminiModel` | Model ID (e.g. `gemini-2.5-flash`, `gemini-3.5-flash-lite`) |
| `autoTap` | Boolean – auto-click answer |
| `liveEnabled` | Boolean – live monitoring |
| `liveLastResult` | Last successful analysis payload |
| `liveStatus` | Status message for the popup |
| `answerHistory` | Array of recent `{ question, answer, at }` |

---

## API & prompt

- **Endpoint:**  
  `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- **Auth:** `x-goog-api-key` header
- **Request** asks for JSON output (`responseMimeType: "application/json"`)
- **Prompt** instructs the model to:
  - Choose only from the given choices
  - Return letter + exact answer text + short explanation
  - Stay in English
  - Handle ambiguity in the explanation field

Example expected response:

```json
{
  "letter": "B",
  "answer": "Paris",
  "explanation": "Paris is the capital of France."
}
```

---

## Permissions

From `manifest.json`:

- `storage` – settings and history
- `activeTab` – access the current tab for extraction / clicking
- `https://generativelanguage.googleapis.com/*` – Gemini API

---

## Limitations & notes

- Designed primarily for **Firefox** (Manifest V2 + Gecko ID).
- Best results on pages that match the supported DOM patterns; other layouts will fail extraction.
- The API key lives in the extension. For any public distribution, move the Gemini call to a backend so the key is not exposed.
- Live Mode and AutoTap are oriented toward a local demo; behavior on live Kahoot sessions may be limited or blocked by the site.
- Temporary add-ons do not persist across browser restarts.

---

## Development tips

- Inspect the background page from `about:debugging` to see extracted quiz data and Gemini responses in the console (`[Kahoot AI]` logs).
- Default model and fallbacks are defined in both `popup.js` and `scraper.js` – keep them consistent if you change them.
- To test extraction without Gemini, you can temporarily stub `askGemini` or log the built prompt.
- Message types used between popup and background:
  - `analyze-local-quiz`
  - `select-local-answer`
  - `start-live-local`
  - `stop-live-local`

---

## Security note

Never ship a public version of this extension with a hardcoded or user-entered API key that is sent directly from the client. Use a server-side proxy that holds the key and rate-limits / authenticates users.

---

## Disclaimer

This project is a **local study helper / quiz simulator aid**.  
Do not use it to gain an unfair advantage in live, competitive, or graded quizzes. Respect the terms of any platform you interact with and use AI assistance responsibly.


---
