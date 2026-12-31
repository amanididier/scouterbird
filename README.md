# ScouterBird

ScouterBird is a local-first desktop AI companion with a native universal composer, notes, conversation history, and a Chromium browser companion.

## Windows desktop

The Windows desktop app is built with Tauri 2. The composer supports bring-your-own-key (BYOK) AI providers, including Google Gemini, Grok (xAI), OpenAI, Anthropic Claude, DeepSeek, Groq, Mistral, OpenRouter, Together AI, and custom OpenAI-compatible endpoints.

1. Download the latest Windows installer from [GitHub Releases](https://github.com/amanididier/scouterbird/releases).
2. Open ScouterBird and go to **Settings → AI provider**.
3. Choose a provider, enter its API key, and select **Save key securely**.
4. Set the model ID if you want to use a different model offered by that provider.
5. Use **Test connection** before sending your first prompt.

Provider keys are stored separately in Windows Credential Manager (or the native operating-system keychain). Requests go directly from the desktop app to the selected provider; ScouterBird does not proxy or store those keys on its servers. The existing Gemini key is retained and recognized automatically.

Use **Ctrl + Space** to open the compact composer. The answer card appears only after you send a prompt and animates upward from the composer, with a 10 px gap. Demo mode remains available for interface testing and is always labelled as simulated.

The Settings → About page checks GitHub Releases for a newer version. On Windows, choose **Download and install** to download the official release installer, verify its SHA-256 digest, close ScouterBird, and launch the installer from the app update flow. When a desktop version is bumped and merged to `main`, the Windows workflow publishes a matching versioned GitHub release after the installer build succeeds. The release includes the Windows `.exe` asset and GitHub-provided SHA-256 digest required by the in-app updater.

## Browser companion

The Chromium extension is in `extension/`. It keeps a local index of open tab titles and URLs. When you send a question from the desktop composer, ScouterBird ranks those tabs against your prompt and reads up to five relevant pages before the AI answers. You can also explicitly scan the current tab, checked tabs, or up to 40 readable tabs after granting website access.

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

