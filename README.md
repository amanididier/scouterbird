# ScouterBird

ScouterBird is a local-first desktop AI companion with a native universal composer, notes, conversation history, and a Chromium browser companion.

## Windows desktop

The Windows desktop app is built with Tauri 2. The composer uses **Google Gemini 3.8 Flash** by default and sends requests directly from the desktop app to Google's Gemini API. Your Gemini API key is stored in Windows Credential Manager; it is not written to the notes/conversation store or sent through a ScouterBird server.

1. Download the latest Windows installer from [GitHub Releases](https://github.com/amanididier/scouterbird/releases).
2. Open ScouterBird and go to **Settings → AI provider**.
3. Paste your Gemini API key and choose **Save key securely**.
4. Keep **Google Gemini** selected. The model is fixed to `gemini-3.8-flash`.
5. Use **Test connection** before sending your first prompt.

Demo mode remains available for interface testing and is always labelled as simulated.

## Browser companion

The Chromium extension is in `extension/`. It keeps a local index of open tab titles and URLs, then reads page contents only after you explicitly request a scan. It can scan the current tab, checked tabs, or up to 40 readable tabs after you grant website access.

See [extension installation and privacy notes](extension/README.md).

## Development

Requirements: Bun, Rust stable, and the Windows WebView2 runtime for desktop development.

```sh
git clone https://github.com/amanididier/scouterbird.git
cd scouterbird
bun install
bun run dev
```

Build the Windows desktop app:

```sh
bun run tauri build --bundles nsis
```

Run the test suite:

```sh
bun run test
```

## Releases and updates

Every push to `main` runs the Windows desktop build and uploads a 30-day installer artifact to GitHub Actions. To publish the first release from the Actions tab, run **Build ScouterBird for Windows** with `release_tag` set to a version such as `v0.2.0`; future version tags pushed to GitHub publish automatically. The app's **Settings → About** page checks GitHub Releases for a newer version and links to its download page.

## Browser bridge reliability and verification

The desktop and browser companion communicate through a registered Chrome Native Messaging host and an authenticated loopback bridge. The desktop persists pending commands and results; the extension persists unacknowledged results and retries after service-worker or desktop restarts. Browser-instance IDs prevent Chrome and Edge tab-ID collisions, and a new desktop session triggers tab resynchronization.

The floating composer is a dedicated Tauri WebView. Native show/hide events are synchronized with its React state; the main workspace composer does not control or accidentally reveal the separate overlay window.

The Windows and macOS workflows run application tests, type checks, frontend builds, durable bridge tests, and Chromium end-to-end tests for the extension's Shift+H highlights, reading rail, Clear action, and selection Copy pill. They then build the platform installer and smoke-test authenticated native messaging. Downloadable build artifacts are attached to successful workflow runs.

