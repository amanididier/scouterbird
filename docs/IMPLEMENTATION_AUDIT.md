# ScouterBird implementation audit and delivery status

Audit date: 2026-12-15
Base inspected: Lovable-generated `main`
Implementation branch: `desktop-native-foundation`

## Summary

The original Lovable repository was a useful UI prototype plus an incomplete Tauri scaffold. This branch adds the first real desktop/reading integrations while preserving the ScouterBird brand and three-state composer.

The changes are source-level implementation only. They have not yet been compiled or run on Windows/macOS in this environment.

## Implemented in this branch

### Desktop foundation
- Tauri 2 remains the desktop framework.
- Tauri config now uses local generated frontend assets instead of the remote Lovable preview URL.
- Local Vite development server is configured on port 1420.
- Static prerender routes are configured for the main app, history and settings.
- Separate composer window renders a composer-only surface.
- Native shortcut toggles the floating composer and broadcasts visibility to the webview.
- Response Insert writes to the system clipboard, hides the overlay, and simulates paste into the previously active app with a copy fallback.
- Floating window resizes to the visible composer/response content and remains anchored to its current monitor.
- Launch-at-startup toggle is connected to the native autostart plugin.
- Shortcut settings are sent to the native global shortcut manager.
- Composer open/close and history continuation invoke the native overlay.
- Cross-window localStorage state events synchronize settings, conversations and active conversation.
- Windows NSIS and macOS DMG bundling targets remain configured.
- CI workflow builds Windows, macOS Apple Silicon and macOS Intel artifacts and compiles the native messaging host.
- App icons are generated from the existing ScouterBird SVG during CI.

### Hybrid AI
- Lovable AI remains the default provider for immediate testing, routed through the hosted ScouterBird chat endpoint from Rust in the desktop runtime.
- Gemini BYOK is wired to Gemini streaming generation.
- Gemini key is saved/read/deleted through Rust keyring integration using Windows Credential Manager or macOS Keychain.
- Provider/model selection and connection testing are available in Settings.
- Demo provider remains clearly labelled and available for UI testing.

### Reading and documents
- PDF selectable-text extraction through PDF.js.
- DOCX extraction through Mammoth.
- Text, Markdown, CSV, JSON and source-code file extraction.
- A Read Faster composer action provides a guided reading prompt.
- Browser extension scans the current tab or user-selected tabs.
- Extension first estimates local keyword relevance, then asks the Lovable AI endpoint to semantically rank candidate passages.
- Translucent in-page highlights use green (80–100), blue (66–79), yellow (50–65) and red (below 50).
- Marker rail shows counts, passage previews, previous/next navigation, play/stop auto-navigation and clear highlights.
- Selected-text toolbar exposes Copy, Notes and Ask ScouterBird.
- Browser context includes page title, URL, reading goal, ranked passages and page text.

### Browser-to-desktop bridge
- Chromium Manifest V3 extension source added.
- Rust native messaging host source added.
- Windows and macOS host-registration scripts added.
- Desktop app starts a loopback listener on 127.0.0.1:47821.
- A random local bridge token is shared between the app and native host; user-triggered page context is forwarded as a Tauri event.
- Extension only reads pages after the user selects tabs and grants site access.

## Still incomplete or requiring validation

1. No Windows/macOS native build has been successfully run in this environment. GitHub Actions must be checked after the branch workflow is triggered.
2. The hosted Lovable AI endpoint must remain deployed and reachable. The desktop app currently uses the existing Lovable preview endpoint as its default; override with `SCOUTERBIRD_LOVABLE_CHAT_URL` when building against a different endpoint.
3. The extension semantic ranking endpoint also points to the current Lovable preview deployment. If that deployment changes, update `extension/popup.js`.
4. The native messaging host must be built and registered with the extension ID using the supplied platform scripts.
5. The current marker first pass is local keyword candidate extraction; Lovable AI then ranks the candidates. This is not a calibrated scientific confidence score.
6. Active foreground application title/process detection is not yet implemented.
7. Screen/region capture and OCR are not yet implemented.
8. Scanned-PDF OCR is not included; PDF.js extracts selectable text only.
9. Native paste insertion is implemented as a best-effort keyboard shortcut; it still needs platform testing and may require macOS Accessibility permission or fall back to copy for unsupported apps.
10. Conversation/settings persistence still uses webview localStorage, not SQLite.
11. Launch-at-startup is wired to the native autostart plugin but still needs platform smoke testing.
12. OpenAI-compatible BYOK is still disabled.
13. Voice input is not implemented.
14. Native multi-monitor, focus restoration, shortcut conflict behavior and tray interactions require real platform testing.

## Immediate verification sequence

1. Run the GitHub Actions workflow for `desktop-native-foundation`.
2. Fix compile/build errors reported by Windows and macOS jobs.
3. Install the Windows artifact and test global shortcut, composer window, Lovable AI and Gemini keychain.
4. Install the macOS artifact and repeat the same tests.
5. Build/register the native messaging host, load the extension unpacked and test tab scan, semantic ranking, marker navigation and context handoff.
6. Only after these tests pass should this branch be merged into `main`.

## Acceptance criteria

A release is ready only when the installed native app can be summoned over another application, display all three composer states, stream a real Lovable or Gemini answer, preserve conversations across its windows, extract selectable PDF/DOCX content, and receive user-selected browser-tab context with visible relevance highlights.
