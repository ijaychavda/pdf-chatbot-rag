# PDF Chatbot (RAG) — Clean iOS-Style Full-Stack App

Full-stack **Multi-PDF Chatbot powered by Hybrid RAG** (Semantic + SQLite FTS5 BM25 + Reciprocal Rank Fusion), designed with a clean **iOS-inspired UI** (Light/Dark Mode, frosted glass navigation bars, spring transitions, floating composer, responsive mobile bottom tab bar, and split-view interactive PDF viewer).

---

## Features Built & Working
- **Login & Authentication (`/login`, `/signup`, `/forgot-password`)**
  - Argon2id password hashing + `httpOnly` session cookies + active device revocation
  - **Continue with Google** (real OAuth 2.0 + PKCE `S256` backend flow — add keys in `apps/api/.env` to activate)
  - One-click **Demo Workspace** (`demo@pdfchat.local` / `Demo@12345`) preloaded with 2 sample PDFs & starter chat
- **Dashboard (`/dashboard`)**
  - Greeting, quick multi-PDF drag-and-drop bar, KPI cards (`Documents`, `Pages Indexed`, `Conversations`, `Storage Used`), Collections, Recent PDFs, Recent Chats, Activity feed
- **Multiple PDF Library (`/library`)**
  - Batch upload (up to 10 PDFs at once), SHA-256 deduplication, PyMuPDF structure-aware chunking, scanned-PDF detection, Collections/Folders, Search/Filter/Sort, Grid & List views, floating multi-select bar (`Chat`, `Compare`, `Move`, `Delete`), rename, re-index, download
- **Split-View Multi-PDF RAG Chat (`/chat`, `/chat/[id]`)**
  - Interactive `react-pdf` viewer with page controls, zoom, document switcher & highlighted citation callout
  - Active PDF source chips (`[doc ×] [+ PDFs]`) + scope presets (`Selected PDFs`, `Collection`, `All Library`)
  - Streaming SSE responses with clickable inline citation pills `[1]` jumping directly to the source PDF & page
  - Modes: `Auto`, `Summarize`, `Compare` (Markdown comparison table), `Exact Quotes`, `Key Points`
  - Copy, Save/Bookmark, Thumbs Up/Down feedback, Export (`.md`, `.pdf`, `.txt`), Mobile `Chat | PDF` segmented control
- **Chat History (`/history`) & Saved Insights (`/saved`)**
  - Chronological grouping (`Pinned`, `Today`, `Yesterday`, `Last 7 Days`, `Older`), full-text search across titles/messages/PDFs, filter by PDF, rename, pin, archive/restore, export, delete
- **Settings (`/settings`) & Command Palette (`Ctrl+K` / `Cmd+K`)**
  - Light / Dark / System theme, Strict Grounding toggle, Top-K chunk tuning, Google OAuth status, active sessions, account deletion

---

## Quick Start (Windows PowerShell)

```powershell
# From project root:
.\start.ps1
```

Or run both servers manually in two terminals:

**Terminal 1 — Backend API (`http://127.0.0.1:8000`):**
```powershell
cd apps/api
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

**Terminal 2 — Web UI (`http://localhost:3000`):**
```powershell
cd apps/web
npm run dev
```

Open **http://localhost:3000** in your browser.

---

## Enabling Real "Continue with Google" OAuth 2.0
1. Go to [Google Cloud Console](https://console.cloud.google.com/) → **Google Auth Platform** (or **APIs & Services → Credentials**) → create an **OAuth Client ID (Web application)**.
2. Add your Gmail under **Test users** (while app status is Testing).
3. Add **Authorized JavaScript origin:** `http://localhost:3000`
4. Add **Authorized redirect URI:** `http://localhost:3000/api/v1/auth/oauth/google/callback`
5. Copy `.env.example` to `apps/api/.env` and fill:
   ```env
   GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
   GOOGLE_CLIENT_SECRET=your-client-secret
   GOOGLE_REDIRECT_URI=http://localhost:3000/api/v1/auth/oauth/google/callback
   ```
6. Restart the FastAPI server — the **Continue with Google** button badge switches to **Ready**.

---

## Optional: Enable Real LLM Synthesis or Deep-Learning Neural Embeddings
Out of the box, the app runs **100% locally with zero API keys** using:
- Word + Character N-gram TF-IDF dense cosine search + **SQLite FTS5 BM25** merged with **Reciprocal Rank Fusion (RRF, k=60)**
- Grounded extractive synthesis with inline citations and comparison tables

To upgrade in `apps/api/.env`:
- **Gemini LLM:** Set `GEMINI_API_KEY=...`
- **OpenAI LLM:** Set `OPENAI_API_KEY=...`
- **Neural Embeddings (`sentence-transformers`):** Set `EMBEDDING_BACKEND=sentence-transformers` (uses `all-MiniLM-L6-v2` and downloads ~90 MB on first use)

---

## Architecture Spec
See [PDF_CHATBOT_RAG_SPEC.md](./PDF_CHATBOT_RAG_SPEC.md) for the complete system design, Mermaid diagrams, and PostgreSQL/`pgvector` production migration schema.
