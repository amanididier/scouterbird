# ScouterBird

ScouterBird is a Windows and macOS desktop AI companion with a system-wide floating composer and an optional Chromium reading extension.

It is built with Tauri 2, Rust, React, TypeScript and the existing TanStack Router UI. The desktop app is the primary product; the browser extension is a companion for reading selected tabs and highlighting relevant passages.

## Current capabilities in this branch

- Three composer states: compact, expanded and response.
- Native Tauri main and floating composer windows.
- Global shortcut registration with a configurable shortcut setting.
- Lovable AI testing provider through the ScouterBird hosted chat endpoint.
- Gemini BYOK with the key stored in the operating-system credential store.
- Local conversation/settings persistence in the webview storage.
- PDF, DOCX and text/Markdown/CSV/source-file text extraction.
- Chromium Manifest V3 extension for user-selected tab reading.
- AI-ranked webpage passages through Lovable AI, with local keyword scoring as a fallback.
- Translucent green, blue, yellow and red passage highlights, a marker rail, previous/next navigation and play/stop auto-navigation.
- Selection toolbar: Copy, Notes, Ask ScouterBird.
- Authenticated loopback browser-to-desktop context bridge using Chrome Native Messaging.

Native desktop builds and browser-to-desktop integration still require verification on actual Windows and macOS machines. The GitHub Actions workflow builds platform installers and the native messaging host.

## Requirements

### Windows
- Windows 10/11
- Bun
- Rust stable and the MSVC C++ build tools
- WebView2 Runtime

### macOS
- macOS
- Bun
- Rust stable
- Xcode Command Line Tools

## Run the desktop application

```bash
bun install
bun run tauri:dev
```

Build an installer:

```bash
bun run tauri:build
```

Tauri build configuration runs the frontend build and packages the generated assets from `.output/public`.

## AI providers

### Lovable AI
Lovable AI is the default testing provider. The desktop app calls the hosted ScouterBird chat endpoint through Rust so the webview does not need browser CORS access.

Default endpoint:
`https://id-preview--4726f3a5-fdb6-40f4-9301-32b839fc7fe4.lovable.app/api/chat`

To override it for a local build, set `SCOUTERBIRD_LOVABLE_CHAT_URL` in the environment before launching ScouterBird.

The browser preview uses `/api/chat` unless `VITE_SCOUTERBIRD_LOVABLE_API_URL` is set.

### Gemini BYOK
1. Open ScouterBird → Settings → AI provider.
2. Choose Google Gemini.
3. Paste your Gemini API key and save it.
4. The key is stored in Windows Credential Manager or macOS Keychain through the Rust keyring integration.
5. Choose the model ID in settings and test the connection.

The key is not written to localStorage or conversation history.

## Install the browser extension

1. Build the native messaging host:
   ```bash
   cargo build --release --manifest-path native-host/Cargo.toml
   ```
2. Open `chrome://extensions` or `edge://extensions`.
3. Enable Developer mode and choose **Load unpacked**.
4. Select the `extension/` directory and copy its extension ID.
5. Copy the native host executable next to the relevant install script:
   - Windows: `native-host/scouterbird-native-host.exe`
   - macOS: `native-host/scouterbird-native-host`
6. Run `native-host/install-windows.ps1` in PowerShell or `native-host/install-macos.sh` in Terminal. Enter the extension ID when prompted.
7. Restart the browser and ScouterBird.

The extension asks for website access when the user chooses tabs to scan. It does not continuously read pages. The selected tab's title, URL, page text and marked passages are sent to the running desktop app through a loopback connection authenticated by a local random token.

### Reading marker scale

- Green: 80–100% relevance.
- Blue: 66–79%.
- Yellow: 50–65%.
- Red: below 50%, which means lower relevance, not that the passage is useless.

The extension first computes a local keyword estimate, then asks Lovable AI to semantically rank the candidate passages. If the hosted AI endpoint is unavailable, the local estimate remains visible. These percentages are relevance estimates, not factual-confidence scores.

## Build artifacts

GitHub Actions: `.github/workflows/desktop-build.yml`

Run it manually from the Actions tab or push to the configured branches. It produces Windows, macOS Apple Silicon and macOS Intel artifacts, plus the native messaging host binary.

## Important verification notes

- The hosted Lovable AI endpoint must remain deployed and reachable for the Lovable provider and extension semantic ranking.
- Gemini BYOK is available in the native desktop runtime, not browser preview.
- Native messaging requires the extension ID to be registered in the browser's native host manifest.
- Screen capture/OCR for scanned PDFs and full active-application content extraction are not yet implemented. Insert performs a best-effort native paste into the previously active application; macOS may require Accessibility permission, and unsupported targets fall back to copying the response.
- Scanned PDF OCR is not included; PDF.js extracts selectable text.
