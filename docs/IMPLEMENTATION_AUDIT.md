# ScouterBird implementation audit

Audit date: 2026-12-15
Audited ref: main
Working branch: desktop-native-foundation

## Executive summary

The Lovable-generated repository contains a useful React composer prototype and an initial Tauri 2 shell. It is not yet a distributable or verified native desktop application. Several settings and actions are UI-only, and the current build configuration still depends on the hosted Lovable preview and TanStack Start server runtime.

Preserve the existing brand, visual tokens, onboarding, history/settings screens, demo provider, and the three-state composer where practical. Rework the runtime boundary so the product is a self-contained Tauri desktop app.

## Implemented foundation

- ScouterBird name and a single African-grey-parrot SVG mark.
- Black/white visual palette with restrained light-blue accents.
- Compact, expanded, and response composer UI with Markdown rendering and streaming presentation.
- Conversation history with search, rename, continue, and delete.
- Onboarding, overview, settings, light/dark/system theme.
- Clearly labelled deterministic demo provider.
- Initial Lovable AI Gateway server route.
- Tauri 2 Cargo project, main/composer window declarations, global-shortcut, autostart, clipboard and tray scaffolding.
- Initial test setup and one route-matching test.

## Critical blockers

1. `src-tauri/tauri.conf.json` points `frontendDist` at a remote Lovable preview URL. A packaged app must load locally bundled frontend assets.
2. The Vite configuration is generated around TanStack Start/Nitro. The chat API route runs in that server environment; a packaged static Tauri webview does not automatically run that server.
3. The native Rust shortcut toggles the composer window, while React maintains a separate `composerOpen` store value. There is no native-to-frontend event bridge, so opening the window does not reliably open the composer UI.
4. The composer window currently loads the same application shell as the main window. The `overlay=1` query is not used to render a composer-only surface.
5. The native shell registers a hard-coded Ctrl+Space shortcut. Settings changes and pause state are not synchronized with the native shortcut registration. The macOS default and OS shortcut conflicts need deliberate handling.
6. The native shell expects a default window icon, but no `src-tauri/icons` assets are present in the repository tree.
7. The current store persists to browser localStorage. Cross-window synchronization and robust desktop persistence are not implemented.
8. The Lovable AI Gateway is the only real AI route. Gemini and OpenAI-compatible options are disabled placeholders; there is no secure OS credential storage or native provider client.
9. The response action labelled Insert only copies text. It does not insert into the previously active application.
10. Active-app awareness, screen capture, launch-at-startup controls, and several permissions are UI settings rather than completed native integrations.
11. Attachments are limited to small text-like files in the web UI. Images and PDFs are not actually parsed.
12. No browser extension or native messaging host exists.
13. No Windows/macOS CI build workflow or meaningful native integration test suite exists.

## Implementation plan

### P0 — Make the desktop app genuinely buildable
- Replace hosted `frontendDist` with local Vite build output.
- Use a client-only frontend build suitable for Tauri; remove runtime dependence on TanStack Start/Nitro for desktop execution.
- Add Tauri dev/build scripts, local dev URL, required frontend entry points, icons, and platform bundle configuration.
- Make the main window and composer window render distinct surfaces.
- Add a native event bridge for show/hide/focus and synchronize the React state.
- Make shortcut registration configurable and report conflicts instead of silently failing.

### P1 — Make the core composer real
- Preserve the three visual states and refine their native window sizing/positioning.
- Implement reliable focus restoration and Escape dismissal.
- Add persistent shared conversation/settings state across windows.
- Implement Gemini BYOK and OpenAI-compatible providers with secure OS credential storage and streaming.
- Keep demo mode clearly labelled and usable without credentials.

### P2 — Complete desktop integrations
- Implement copy, controlled paste, and best-effort native text insertion with explicit permission/fallback behavior.
- Implement active-window metadata only when enabled.
- Implement explicit screenshot/region capture only when requested.
- Implement real file attachment extraction for supported text, PDF, and image workflows.
- Connect startup settings and tray controls to native behavior.

### P3 — Companion browser extension
- Build a Chromium Manifest V3 extension.
- Implement user-triggered selected text/page extraction and insertion in supported editors.
- Add authenticated native messaging between extension and desktop host.
- Provide install, permission, connection, and troubleshooting documentation.

### P4 — Release quality
- Add unit, component, native integration, and smoke tests.
- Add GitHub Actions build jobs for Windows and macOS.
- Validate installers on actual Windows and macOS environments.
- Document signing/notarization requirements and release procedure.

## Acceptance criteria

ScouterBird is not complete until it can be installed as a native application on Windows and macOS, summoned globally over another app, show the compact/expanded/response states, stream a real AI answer, preserve conversations, dismiss cleanly, and return focus to the previous app. Browser intelligence must be delivered by a real optional extension, not simulated inside the desktop UI.

## Verification status

This audit is source-code inspection only. The current environment could not clone the repository for local compilation, so no build or native runtime behavior is claimed as tested.
