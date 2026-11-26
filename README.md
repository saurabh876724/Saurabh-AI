# Saurabh AI

A local-first personal AI assistant with a React interface, a FastAPI backend, SQLite storage, and support for OpenAI-compatible chat gateways. Provider credentials stay on the backend and are never exposed to browser JavaScript.

Saurabh AI is designed for real everyday work: streaming conversations, document analysis, file generation, explicit long-term memory, model verification, and permission-gated agent tools—without pretending that unconfigured features are available.

## Screenshots

These images were captured from the actual running application using an isolated local profile. They contain no API keys, conversations, files, or other user data.

| Welcome screen | Provider configuration | Model registry |
| --- | --- | --- |
| ![Saurabh AI welcome screen](screenshots/welcome.png) | ![Provider settings](screenshots/providers.png) | ![Model settings](screenshots/models.png) |

## Overview

Saurabh AI runs primarily on `127.0.0.1`. The backend owns all provider credentials, local authentication, persistence, file handling, document extraction, and AI requests. The frontend communicates only with the backend and receives masked provider status—not secrets.

The application supports two chat gateways independently:

- **Coarena** — 20 registered models.
- **CanTrustAI** — 3 namespaced models, including `anthropic/claude-haiku-5.5`.

Model capabilities are tri-state: verified supported, verified unsupported, or untested. Availability is recorded only after a real provider probe.

## Key features

### Chat and conversations

- Streaming responses with stop, retry, edit-and-resend, and regeneration.
- Markdown rendering, syntax-highlighted code, and per-block copy controls.
- Per-conversation model selection and token usage reporting.
- Conversation history, projects, search, rename, archive, and delete.
- Honest provider error messages, including plan and billing restrictions.

### Models and providers

- 23 registered models with family, vendor, provider, and capability metadata.
- Independent Coarena and CanTrustAI configuration.
- Role preferences for default, coding, reasoning, fast, and vision models.
- Live model verification with availability, latency, vision, and tool-call results.
- Provider keys stored only in the backend `.env` file and masked in the UI.

### Files and documents

- Upload and extraction for PDF, DOCX, TXT, CSV, XLSX, PPTX, PNG, JPG, and JPEG.
- File type validation using both extension and magic bytes.
- Explicit partial-extraction indicators such as `12/40 pages` or `3/30 rows`.
- Document generation in PDF, DOCX, XLSX, and PPTX formats.
- Upload-size and extracted-context limits.

### Memory and agent tools

- Explicit long-term memory for preferences, facts, instructions, and project context.
- Add, edit, disable, or delete memory entries; nothing is saved automatically.
- Permission-gated agent tools with a complete execution log.
- File tools restricted to `AGENT_WORKSPACE`.
- Python execution and browser automation disabled by default and require approval.

### Voice, search, and images

- Browser speech recognition and synthesis with no credentials.
- Optional OpenAI-compatible server speech providers.
- Web-search integration through Tavily or Brave when configured.
- Dedicated image-generation provider integration when configured.
- Clear disabled states instead of fake search or image results.

### Local-first security

- Loopback-only default binding.
- Local access token and HttpOnly session cookie.
- Server-side credential handling.
- Path-traversal protection and upload validation.
- Request-size limits and sanitized provider errors.

## Technology stack

| Layer | Technologies |
| --- | --- |
| Backend | Python 3.10+, FastAPI, Pydantic, pydantic-settings, Uvicorn |
| AI providers | OpenAI Python SDK, OpenAI-compatible HTTP APIs, SSE streaming |
| Storage | SQLite with numbered migrations |
| File processing | PyMuPDF, python-docx, openpyxl, python-pptx, Pillow, ReportLab |
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, Zustand |
| UI utilities | Framer Motion, Lucide, React Markdown, Highlight.js |
| Desktop | Tauri v2, Rust |
| Testing | pytest, pytest-asyncio, Vitest, Testing Library, jsdom |

## Architecture

```mermaid
flowchart LR
    UI[React + TypeScript UI] -->|HTTP / SSE| API[FastAPI backend]
    API --> DB[(SQLite)]
    API --> AUTH[Local token + session guard]
    API --> FILES[File validation + extraction]
    API --> DOCS[Document generation]
    API --> MEM[Explicit memory]
    API --> AGENT[Permission-gated agent tools]
    API --> GATEWAY[Chat gateway]
    GATEWAY --> COARENA[Coarena]
    GATEWAY --> CANTRUST[CanTrustAI]
    API --> SEARCH[Search provider]
    API --> IMAGE[Image provider]
    API --> VOICE[Voice provider]
```

The backend mounts the built frontend when `frontend/dist` exists. During development, Vite proxies `/api` requests to the backend and injects the local access token server-side, so the token never reaches browser JavaScript.

## Project structure

The existing backend/frontend/desktop architecture is preserved. The only new top-level content folder is `screenshots/`.

```text
Saurabh-AI/
├── backend/
│   ├── app/
│   │   ├── api/routers/       # HTTP routes and request schemas
│   │   ├── agents/            # Tool definitions and permission-gated runner
│   │   ├── core/              # Settings, errors, security, runtime helpers
│   │   ├── database/          # SQLite connection and migrations
│   │   ├── providers/         # Chat gateways, registry, search, image, voice
│   │   ├── services/          # Chat, conversations, files, documents, memory
│   │   └── utils/             # Markdown and safe-path helpers
│   ├── requirements.txt
│   └── requirements-dev.txt
├── frontend/
│   ├── src/
│   │   ├── components/        # Chat UI, sidebar, panels, settings
│   │   ├── hooks/             # Speech, autoscroll, click-outside
│   │   ├── lib/               # API client, SSE reader, formatting, types
│   │   ├── store/             # Zustand application store
│   │   ├── styles/            # Tailwind theme
│   │   └── test/              # Frontend test setup
│   ├── package.json
│   └── package-lock.json
├── desktop/
│   └── src-tauri/             # Tauri shell, installer config, icons
├── screenshots/               # Genuine application screenshots
├── tests/                     # Backend tests and OpenAI-compatible test double
├── .env.example               # Credential-free environment template
├── .gitignore
├── launch.pyw                 # Windows double-click launcher
├── pytest.ini
└── README.md
```

Runtime data—including the SQLite database, uploads, generated documents, local token, logs, and browser profile—is stored under `storage/` and ignored by Git.

## Requirements

- Python 3.10 or newer.
- Node.js 20 or newer and npm.
- Git.
- Optional for the Tauri installer: Rust 1.77.2 or newer and the Tauri CLI.

The commands below use Git Bash on Windows. On macOS or Linux, use `source backend/.venv/bin/activate` instead of `source backend/.venv/Scripts/activate`.

## Installation and setup

### 1. Clone the repository

```bash
git clone https://github.com/saurabh876724/Saurabh-AI.git
cd Saurabh-AI
```

### 2. Create the Python environment

```bash
python -m venv backend/.venv
source backend/.venv/Scripts/activate
python -m pip install --upgrade pip
python -m pip install -r backend/requirements.txt -r backend/requirements-dev.txt
```

### 3. Install frontend dependencies

```bash
npm --prefix frontend install
```

### 4. Create your local environment file

```bash
cp .env.example .env
```

`.env.example` contains no credentials. Keep `.env` local and never commit it.

## Environment configuration

All backend settings are read from `.env`. You can edit the file directly or configure providers in **Settings → Providers** after starting the app.

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_HOST` | `127.0.0.1` | Backend bind address |
| `APP_PORT` | `8000` | Backend port |
| `APP_CORS_ORIGINS` | local Vite origins | Allowed frontend origins |
| `APP_TOKEN` | empty | Fixed local token; empty means auto-generate |
| `MAX_UPLOAD_MB` | `25` | Maximum upload size |
| `MAX_CONTEXT_CHARS` | `24000` | Extracted-text limit per prompt |
| `COARENA_API_KEY` | empty | Coarena chat credential |
| `COARENA_BASE_URL` | `https://coarena.ai/api/v1` | Coarena-compatible endpoint |
| `COARENA_MAX_RPM` | `30` | Client-side request throttle |
| `CANTRUST_API_KEY` | empty | CanTrustAI chat credential |
| `CANTRUST_BASE_URL` | `https://api.cantrustai.xyz/v1` | CanTrustAI-compatible endpoint |
| `CANTRUST_MAX_RPM` | `30` | Client-side request throttle |
| `SEARCH_PROVIDER` | `none` | `tavily`, `brave`, or `none` |
| `SEARCH_API_KEY` | empty | Search provider credential |
| `IMAGE_PROVIDER` | `none` | `openai` or `none` |
| `IMAGE_API_KEY` | empty | Image provider credential |
| `STT_PROVIDER` | `browser` | `browser`, `openai`, or `none` |
| `TTS_PROVIDER` | `browser` | `browser`, `openai`, or `none` |
| `VOICE_API_KEY` | empty | Server speech credential |
| `AGENT_WORKSPACE` | project root | Only directory tree file tools may access |
| `AGENT_ALLOW_PYTHON` | `false` | Enable approval-gated Python execution |
| `AGENT_ALLOW_BROWSER` | `false` | Enable approval-gated browser automation |
| `AGENT_TOOL_TIMEOUT_SECONDS` | `30` | Agent tool timeout |

See [.env.example](.env.example) for the complete template.

## How to run

### Production-style single process

Build the frontend once, then start the backend. FastAPI serves the built UI and API from the same origin.

```bash
npm --prefix frontend run build
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000>.

### Development mode with hot reload

Terminal 1:

```bash
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
```

Terminal 2:

```bash
npm --prefix frontend run dev
```

Open <http://127.0.0.1:5173>.

### Windows double-click launcher

`launch.pyw` starts the backend if needed, opens an app-style Chrome or Edge window, and stops only the server it started when the window closes. Server output is written to `storage/server.log`.

The launcher requires the Python environment at `backend/.venv/Scripts/python.exe`.

### Tauri desktop shell

The `desktop/` folder contains a Tauri v2 shell and Windows NSIS configuration. A prebuilt installer is not included; building one requires the Rust toolchain.

```bash
npm --prefix desktop install
npm --prefix desktop run build
```

The installer is generated under `desktop/src-tauri/target/release/bundle/nsis/`.

## Provider setup

1. Start the application.
2. Open **Settings → Providers**.
3. Paste a Coarena or CanTrustAI key into its field.
4. Select **Save to local .env**.
5. Open **Settings → Models** and use **Test** or **Test 23** to verify the models your account can actually use.

The backend writes keys to `.env`. The browser receives only a masked hint, never the credential itself.

Web search, image generation, and server speech each require their own provider configuration. Browser speech works without a key.

## Testing

```bash
# Backend
python -m pytest -q

# Frontend
npm --prefix frontend test

# Type checking
npm --prefix frontend run typecheck

# Production build
npm --prefix frontend run build
```

Verified results for this repository:

- **153 backend tests passed.**
- **99 frontend tests passed.**
- **TypeScript type checking passed.**
- **Production frontend build passed.**

The frontend test suite emits React `act(...)` warnings in several Composer tests, but all tests pass.

## Security and privacy

- Provider keys are stored only in the backend `.env` file.
- The local access token is generated into `storage/app_token.txt` unless `APP_TOKEN` is set.
- Production sessions use an HttpOnly, SameSite=strict cookie.
- Conversations, memory, files, documents, and logs stay in local SQLite/storage.
- Prompts, replies, and uploaded content leave the machine only when sent to a configured provider.
- File tools cannot escape `AGENT_WORKSPACE`.
- Sensitive agent actions require approval and are logged.

This application is intended for local use. Do not expose it through a public reverse proxy without adding proper remote authentication and transport security.

## Current limitations

- Image generation and web search require separate provider credentials and are disabled by default.
- Server speech requires an OpenAI-compatible audio provider; browser speech availability depends on the browser.
- Python and browser agent tools are disabled by default.
- The Tauri installer configuration has not been compiled into a release binary on this machine.
- Model availability depends on the provider account and its allowlist.

## Future improvements

- Automated CI for backend tests, frontend tests, type checking, and production builds.
- Prebuilt Windows installers and signed release artifacts.
- Retrieval-augmented generation over locally stored documents.
- Additional document formats and OCR support.
- Automated local backup and portable export tools.
- More provider adapters and account-aware model discovery.
- Expanded accessibility and internationalization support.

## Troubleshooting

**“Failed to fetch” in the browser.**

The backend is not running. Start Uvicorn and verify <http://127.0.0.1:8000/api/health>.

**“Invalid or missing local access token.”**

Restart the backend and reload the page. In development, keep Vite on port `5173` and the backend on port `8000`.

**A model is untested or unavailable.**

Open **Settings → Models** and run a live test. The app does not invent capabilities or availability.

**The provider returns a plan or billing error.**

The provider's own message is shown in the chat. Choose a model included in your plan or update the provider account.

**Search or image generation is unavailable.**

Configure the corresponding provider in **Settings → Providers**. The UI intentionally reports the feature as unavailable until then.

**Port 8000 is already in use.**

Change `APP_PORT` in `.env` and pass the same port to Uvicorn.

## Author

**Saurabh Bhusare** — final-year student focused on Python, machine learning, generative AI, and full-stack AI application development.

Project: **Saurabh AI**

GitHub: [saurabh876724](https://github.com/saurabh876724)
