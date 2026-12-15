# ScouterBird browser companion

This is an optional Chromium Manifest V3 extension. It reads only tabs the user explicitly asks it to scan, highlights relevant passages in-page, and forwards the extracted context to the running ScouterBird desktop app through Chrome Native Messaging.

## Development install

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable Developer mode.
3. Choose **Load unpacked** and select this `extension/` folder.
4. Open the extension popup, enter a reading goal, and scan the current tab. Scanning other selected tabs prompts for each site's permission.

## Native messaging

Build the Rust host in `native-host/` with `cargo build --release`. Install the executable and register `app.scouterbird.bridge.json` in the browser's NativeMessagingHosts registry/location. The manifest's `allowed_origins` must contain the extension ID shown by the browser.

The desktop app must be running for context forwarding. The native host reads the shared local bridge token created by ScouterBird and forwards user-requested page context to its loopback listener.

## Reading markers

- Green: 80–100% relevance.
- Blue: 66–79%.
- Yellow: 50–65%.
- Red: below 50% (low relevance, not automatically irrelevant).

The initial extension scorer uses transparent lexical matching against the reading goal. The captured page text and marked passages are sent to ScouterBird so its selected AI provider can reason over the content. It does not claim that local marker percentages are AI confidence scores.
