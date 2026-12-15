# ScouterBird browser companion

The Chrome and Microsoft Edge extension keeps a live index of your open HTTP/HTTPS tabs. It updates when tabs open, close, change URL/title, or become active. Page contents are not collected in the background.

## Install

1. Download the latest successful **Package ScouterBird browser extension** artifact from the repository's Actions tab.
2. Extract the ZIP file.
3. Open `chrome://extensions` (or `edge://extensions`).
4. Enable **Developer mode**, choose **Load unpacked**, and select the extracted folder containing `manifest.json`.
5. Open the ScouterBird desktop app at least once. It registers the native messaging host with Chrome and creates a random bridge credential in the operating system credential vault.
6. If Chrome was already running during the first desktop launch, restart Chrome once so it discovers the newly registered native messaging host.

The toolbar icon is intentionally informational only. There is no popup, side panel, chat surface, or extension tab.

## Use it

- **Shift + H** applies the existing multi-colour reading highlights.
- The floating vertical reading rail navigates highlighted passages and can clear them.
- Selecting text exposes the compact Copy action.
- The extension keeps open-tab metadata locally and sends it to the desktop through Chrome Native Messaging.
- From the desktop composer, open **Browser context** to request the active tab, choose a specific open tab, or explicitly capture a page. Page capture requires site access to have been granted in the extension settings.
- Page content is captured only after you explicitly request a scan from the ScouterBird desktop app or use the selection context action.
- Website access is permission-gated. Grant access only to sites you want ScouterBird to read.

Browser-internal pages such as `chrome://`, browser settings, and some protected pages cannot be read by extensions.

## Authenticated desktop bridge

The extension never makes direct HTTP requests to the desktop's localhost endpoint. It connects to the registered `app.scouterbird.browser` Native Messaging host. Chrome and Edge verify the extension identity against their native host manifest. The native host obtains a separate random credential from the operating system credential vault and presents it to the desktop's loopback-only bridge.

The desktop rejects requests without that credential. The credential is not exposed to page scripts, extension content scripts, or website origins. The loopback listener binds only to `127.0.0.1`.

This protects the bridge from ordinary websites and unrelated browser origins. It is not intended to defend against malware already running as the same operating-system user, which may be able to invoke that user's credential vault.

## Privacy

The extension tracks open-tab metadata locally. Page content is captured only after an explicit desktop capture request, scan, or selection action. Desktop-to-browser commands are persisted by the desktop, leased to the extension, and acknowledged only after the result is durably stored. The extension also persists command results locally until the desktop acknowledges them. Both directions retry after disconnection or service-worker restarts; duplicate browser events are suppressed using stable event IDs. A site permission is required before its page content can be read. You can revoke site access in Chrome's extension settings at any time.

## Relevance highlights

When you provide a reading goal, the extension marks matching passages on each scanned page. The marker score is a local lexical relevance heuristic, not an AI confidence score:
- Green: 80–100%
- Blue: 66–79%
- Yellow: 50–65%
- Red: below 50%
