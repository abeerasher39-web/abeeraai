# Abeera AI

Abeera AI is a local-first assistant website with a responsive chat workspace, saved conversations, projects, reminders, a local file library, plugin preferences, themes, and optional local image generation. Chat replies come from **your Ollama model** and stream into the conversation as they are generated; the site never substitutes canned answers when the model is unavailable. Successful model discovery is reused for 30 seconds, and Ollama is asked to keep the selected model loaded for 10 minutes after a response to reduce repeat warm-up time.

## Requirements

- Node.js 18 or newer
- [Ollama](https://ollama.com/) installed
- A Gemma model downloaded in Ollama

## Start the website in a browser

Double-click **Start Website.bat** in the project folder. It starts the local backend in the background and opens Abeera AI in your default browser (Chrome or Edge if set as the default). No CMD window or manual command is needed. On first launch, it installs the website dependencies automatically.

Install Ollama separately if needed. If Ollama is installed but the Gemma model is missing, double-click **Download Gemma Model.bat** once; it downloads the default model without requiring you to type a command. The download can be several gigabytes.

## Windows desktop application

To create a Windows installer, double-click **Build Windows App.bat**. This one-time build requires Node.js 18 or newer and an internet connection to download the Electron packaging tools. The installer is generated in `dist`. Install it to add Abeera AI to the Start menu and create a desktop shortcut. The desktop app starts its local backend itself and does not open a CMD window or require Node.js on the user's computer.

Ollama is a separate application and must be installed for real AI chat. The desktop app reads optional Ollama settings from a `.env` file in its Electron user-data folder and stores generated images there; chats and library files remain in the browser's local storage.

## Development

For development, open the project folder in VS Code and use **Terminal → New Terminal**:

```powershell
npm.cmd start
```

The website requires its backend; opening `public/index.html` directly as a `file://` URL will not provide the APIs. The backend binds to `127.0.0.1` and is intended for use on this computer. Ollama should be running for AI chat. Abeera AI checks Ollama's installed model tags and automatically selects an installed Gemma model. If `OLLAMA_MODEL` is set and installed, it takes precedence; if that name is stale, Abeera falls back to a detected Gemma model. To choose another model or local server in browser mode, copy `.env.example` to `.env`, set `OLLAMA_MODEL` or `OLLAMA_BASE_URL`, and restart Abeera AI. When no suitable model is available, the site provides the one-click model installation steps instead of returning a fake answer.

## Optional image generation

Image generation uses a locally installed [ComfyUI](https://github.com/comfyanonymous/ComfyUI) server and a compatible checkpoint. Start ComfyUI with its API enabled, copy `.env.example` to `.env`, then set:

```env
COMFYUI_URL=http://127.0.0.1:8188
COMFYUI_CHECKPOINT=your-checkpoint-filename.safetensors
```

Restart Abeera AI. Generated images are stored in `data/images/`. Gemma is a language model and cannot generate images itself, so the Images page clearly reports the ComfyUI setup requirement if it is not configured.

## Where your data lives

- Conversations, projects, reminder metadata, plugin preferences, and theme: this browser's local storage.
- Library uploads: this browser's IndexedDB (up to 20 MB per file).
- Generated images: the local `data/images/` folder.
- Chat prompts: sent to the configured Ollama server on your local network. No third-party AI API keys are needed.

Reminders use browser notifications. Allow notifications in your browser and keep Abeera AI open around the scheduled time. The plugin catalog currently saves connection preferences only; it does not claim to connect to external services.

## Upgrade plans

The Upgrade page reads its plan names, demo prices, feature lists, and displayed usage limits from `config/plans.json`. The owner can edit that file to adjust the values; the page reloads the config when opened. These prices and limits are informational in this local edition—usage is not metered, no paid plan can be activated, and no payment is collected. Paid plan buttons explain that checkout is unavailable. A verified hosted checkout and subscription confirmation flow must be configured before accepting payments or marking a paid plan active.
