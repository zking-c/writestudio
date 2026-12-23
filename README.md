# WriteStudio

A calm, local-first desktop app for writing, planning, and organizing ideas in one place — without cloud accounts or clutter.

> **Honest disclaimer:** I'm trying as hard as possible not to let this turn into AI slop, though I can't promise perfection — the entire app is vibecoded. It started as a personal tool because I wanted story writing to feel simpler and less cluttered. Issues, cleanup ideas, and PRs are always welcome.

## What is WriteStudio?

Instead of juggling a word processor, a notes app, a mindmap tool, a Kanban board, and a spreadsheet across five windows, WriteStudio puts them all inside one offline-first Electron workspace. Every document lives as a local file on your computer (with optional self-hosted or cloud backup sync and optional AI assistance using your own API key or a local Ollama server).

## Who is it for?

- **Fiction writers, authors & screenwriters** who want drafts, scene storyboards, character sheets, outlines, version snapshots, and word goals side by side.
- **Students, researchers & bloggers** organizing essays, structured notes, tables, reading lists, and mindmaps in one distraction-free app.
- **Solo creators & hobbyists** planning projects with Kanban boards, sticky notes, and a quick sketch whiteboard.
- **Privacy-minded / offline users** who prefer local files, no sign-up, no subscription, and full control over whether (and which) AI provider they connect.

*Not built for:* real-time team collaboration or print-ready page layout publishing (e.g. magazines or InDesign workflows).

## Features

- **8 Document Types:**
  - **Text Editor** (rich text, Markdown shortcuts, per-document & selection font picker, custom `.ttf`/`.otf`/`.woff2` fonts, alignment, sanitized paste, outline panel, version history, split view, find & replace)
  - **Table** (keyboard navigation, formula-safe CSV import/export)
  - **Storyboard** (scene cards with drag-and-drop, metadata modal, cover images)
  - **Sticky Notes** (pinning, color cycling)
  - **Kanban** (columns, priorities, drag-and-drop cards)
  - **Mindmap** (dot-grid canvas, floating glass toolbar, `Tab`/`Enter`/`Del`, node resize, undo/redo)
  - **Whiteboard** (pen, eraser, shapes, text, sticky notes, undo/redo, PNG export)
  - **AI Chat** documents & sidebar assistant
- **Desktop UI:** Frameless window with native `titleBarOverlay` (Dark / Light / System), monochrome white/charcoal accent with WCAG-safe `--on-accent` contrast, resizable panels (double-click to reset), context menus, tab drag-and-drop & middle-click close, sidebar filter, quick-delete (`Del` with 5s undo, `Shift+Del` instant), `F2` rename, interactive shortcut recorder, and live DE/EN language switching (no restart needed).
- **Custom Fonts:** Import local `.ttf`, `.otf`, or `.woff2` files (validated by magic bytes and 10 MB size cap). Usable for the entire UI, as the default font for new documents, per document, for inline text selections, and embedded as Base64 `@font-face` inside exported PDFs.
- **AI Assistant / Document Agent:** Free-tier-friendly model catalog (Google AI Studio Gemini 3.x Flash/Lite, OpenRouter `:free`, Groq, z.ai Flash, local Ollama, plus OpenAI/Claude/DeepSeek), live model fetching, custom model ID field, and validated/sanitized document actions (`ws-action`) with undo snapshots and timeouts.
- **Import & Export:** TXT, Markdown, HTML (sanitized), CSV/TSV (UTF-8 BOM + formula-injection escaping), PDF (offscreen sandboxed `BrowserWindow` with embedded custom fonts), Word (`.doc`), PNG, and JSON backups.
- **Storage, Backups & Sync:** Local atomic saves, configurable data folder, scheduled local auto-backups (daily/weekly with rotation), legacy v1 migration/archiving, and optional sync providers (Google Drive, WebDAV/Nextcloud, S3-compatible with AWS SigV4).
- **In-App Updates:** Built-in GitHub Releases updater (Settings → General) supporting both the NSIS installer and the portable `.exe`, with HTTPS host allowlisting, PE header check, and SHA-256 verification.
- **Photopea Panel:** Lazy-loaded external Photopea iframe with clean focus-mode handling.

## Requirements

- Node.js 22+ (Node 24 recommended)
- npm

## Installation & Scripts

```bash
npm install
npm start       # Launch the app (auto-migrates legacy v1 data from userData)
npm test        # Run unit & integration tests (node --test)
npm run check   # Syntax-check main process and preload modules
npm run dist    # Build portable Windows executable
```

## Tech Stack

- **Desktop:** Electron (`^41.2.1`), `electron-builder`
- **Architecture:** CommonJS main process (`src/main/`), native ES modules for renderer (`src/renderer/`) and shared logic (`src/shared/`), zero extra runtime dependencies.
- **Tests:** Node built-in test runner (`node:test` + `node:assert/strict`).

## Security Notes

- The renderer runs isolated (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, custom `app://local/` origin, strict CSP, zero inline event handlers).
- Navigation, popups, and `<webview>` attachments are blocked; all IPC handlers validate `event.senderFrame.url`, IDs, and file paths.
- API keys and sync credentials are encrypted via Electron `safeStorage` (`secrets.bin`) in the OS keystore and never exposed raw to the renderer.
- HTML content, AI actions, pasted markup, and exports pass through the allowlist sanitizer in `src/shared/sanitize.mjs`.
- Custom font imports validate extension, file size (max 10 MB), and binary magic bytes; PDF font embedding runs strictly inside the main process.
- **Never commit** `ws-config.json`, `secrets.bin`, `bootstrap.json`, `.env`, `fonts/`, or local backups. `github-upload.bat` checks for common secret files before committing.

## License

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE).

- **Allowed:** Viewing, forking, modifying, sharing, and using this software for personal or noncommercial purposes.
- **Not allowed:** Selling this software or using it for commercial purposes without explicit permission from the copyright holder.
