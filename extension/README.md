# ScouterBird browser companion

The Chromium extension keeps a live index of your open HTTP/HTTPS tabs. It updates when tabs open, close, change URL/title, or become active, and syncs metadata-only titles and URLs to the running desktop app at startup, on tab changes, and every minute. Page contents are not collected in the background.

## Install for development

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable Developer mode.
3. Choose **Load unpacked** and select this `extension/` folder.
4. Open ScouterBird desktop first so its local browser-context bridge is running.
5. Open the extension popup and choose **Allow all websites** to grant optional page access, or grant access one site at a time when scanning the current tab.

## Use it

- **Current tab** reads the active website for the goal you enter.
- **Selected tabs** reads only the checked tabs.
- **All readable tabs** reads up to 40 open HTTP/HTTPS tabs you have permission to access.
- When you submit a scan, the extension extracts the page text locally, sends the requested context to the running ScouterBird desktop app over `127.0.0.1:17381`, and adds it to the next composer question.
- The AI can already see the live tab titles and URLs. It does not receive page content until you scan tabs and then send your question from the composer.
- The extension also offers a right-click action for selected text.

Browser-internal pages such as `chrome://`, browser settings, and some protected pages cannot be read by extensions.

## Local desktop bridge

The Tauri app listens only on `127.0.0.1:17381` for requests originating from a Chrome extension. The bridge accepts a browser-context payload and emits it to the desktop composer. It does not expose a public network listener. The extension has a narrowly scoped host permission for this loopback endpoint; page-reading permissions remain optional.

## Privacy

The extension tracks open-tab metadata locally. Page content is captured only after you explicitly request a scan. Scans can include one tab, checked tabs, or all readable tabs. A site permission is required before its page content can be read. You can revoke site access in Chrome's extension settings at any time.

## Relevance highlights

When you provide a reading goal, the extension marks matching passages on each scanned page. The marker score is a local lexical relevance heuristic, not an AI confidence score:
- Green: 80–100%
- Blue: 66–79%
- Yellow: 50–65%
- Red: below 50%
