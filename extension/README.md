# ScouterBird browser companion

The extension is intentionally background-only. It has no popup, side panel, chat UI, or extension-owned tabs. Clicking its toolbar button does not open an interface.

## Install

1. Download the `scouterbird-browser-extension` artifact from the latest successful **Package ScouterBird browser extension** workflow run.
2. Extract the ZIP.
3. Open `chrome://extensions` (or `edge://extensions`).
4. Enable **Developer mode**, select **Load unpacked**, and choose the extracted folder containing `manifest.json`.
5. Open ScouterBird desktop so its local browser-context bridge is running.
6. Grant access to the websites you want ScouterBird to read. The extension does not read page contents until you explicitly request it.

## Page tools

- Press **Shift + H** on a normal webpage to identify and highlight passages using green, blue, yellow, and red relevance colours. The floating reading rail navigates between passages and clears highlights.
- Select text to reveal a compact action pill. **Copy** copies the selection; **Send to ScouterBird** queues the selected passage for the desktop composer.
- The right-click **Send selection to ScouterBird** action is also available.
- The toolbar button does not open a popup or side panel.

## Browser awareness and privacy

The extension keeps metadata for open HTTP/HTTPS tabs (title, URL, active/pinned state). It synchronizes that metadata on tab changes, browser startup, and periodic recovery. It does not continuously read website contents.

Page content is captured only after an explicit desktop scan request and only for sites for which the extension has permission. Browser-internal pages and protected pages cannot be read. The extension stores pending bridge events in `chrome.storage.local` so a service-worker restart does not erase queued events.

## Local desktop bridge

The desktop bridge listens only on `127.0.0.1:17381`. The extension sends tab metadata and explicitly captured page/selection context to that local endpoint. The desktop acknowledges accepted events; failed deliveries remain queued for a later retry.

Chrome Manifest V3 service workers can be suspended while idle. The extension is designed to recover from that lifecycle: state and pending events live in extension storage, tab listeners recreate work as needed, and a periodic alarm retries pending deliveries. It does not depend on an always-running JavaScript background process.

## Troubleshooting

- If the toolbar button opens nothing, that is intentional.
- If a page cannot be scanned, grant that site access in Chrome's extension settings and retry.
- If the desktop is closed, pending context stays queued locally and is retried after ScouterBird starts again.
- To remove access to a website, revoke its site permission in Chrome's extension settings.
