# ScouterBird browser companion

The Chrome and Microsoft Edge extension keeps a live index of your open HTTP/HTTPS tabs. It updates when tabs open, close, change URL/title, or become active. Page contents are not collected in the background.

## Install

1. Download the latest successful **Package ScouterBird browser extension** artifact from the repository's Actions tab.
2. Extract the ZIP file.
3. Open `chrome://extensions` (or `edge://extensions`).
4. Enable **Developer mode**, choose **Load unpacked**, and select the extracted folder containing `manifest.json`.
5. Open ScouterBird desktop. It starts a loopback-only HTTP bridge and pairs with the extension using a per-install credential stored in the operating-system credential vault.

The toolbar icon is intentionally informational only. There is no popup, side panel, chat surface, or extension tab.

## Use it

- **Shift + H** applies the existing multi-colour reading highlights.
- The floating vertical reading rail navigates highlighted passages and can clear them.
- Selecting text exposes a compact action pill with **Copy** and **Send to ScouterBird**. Sent text includes its source page title and URL.
- The extension keeps open-tab metadata locally and sends it to the desktop through the authenticated loopback HTTP bridge.
- When you send a desktop question, ScouterBird ranks open tab titles and URLs against your prompt, then reads up to five relevant permitted pages before calling the AI. Captured text is returned in the same request, so the model receives page content before it answers.
- From the desktop composer, open **Browser context** to refresh tabs, use the active tab, capture one page, or choose **Capture all readable tabs** to read up to 40 permitted tabs into your next AI question.
- **Shift + H** reuses the latest research goal when applying reading highlights. AI-selected passages use distinct colours for key ideas, evidence, definitions, and details when the selected provider supports AI passage selection.
- Page content is captured only after you explicitly request it. Site access must be granted in the extension settings for each website you want ScouterBird to read.
- Website access is permission-gated. Grant access only to sites you want ScouterBird to read.

Browser-internal pages such as `chrome://`, browser settings, and some protected pages cannot be read by extensions.

## Authenticated desktop bridge

The desktop owns a local HTTP bridge at `127.0.0.1:17381`. The extension pairs through an extension-origin-checked endpoint, stores the returned random credential in extension storage, and sends authenticated requests directly to the loopback bridge. The desktop stores the per-install credential in the operating-system credential vault.

The desktop rejects requests without that credential. The credential is not exposed to page scripts or website origins. The loopback listener binds only to `127.0.0.1`.

This protects the bridge from ordinary websites and unrelated browser origins. It is not intended to defend against malware already running as the same operating-system user, which may be able to invoke that user's credential vault.

## Privacy

The extension tracks open-tab metadata locally. Page content is captured only after an explicit desktop capture request, scan, or selection action. Desktop-to-browser commands are persisted by the desktop, leased to the extension, and acknowledged only after the result is durably stored. The extension also persists command results locally until the desktop acknowledges them. Both directions retry after disconnection or service-worker restarts; duplicate browser events are suppressed using stable event IDs. A site permission is required before its page content can be read. You can revoke site access in Chrome's extension settings at any time.

## Relevance highlights

When you provide a reading goal, the extension marks matching passages on each scanned page. The marker score is a local lexical relevance heuristic, not an AI confidence score:
- Green: 80–100%
- Blue: 66–79%
- Yellow: 50–65%
- Red: below 50%
