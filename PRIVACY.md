# StyleShift Privacy Policy

_Last updated: 2026-11-26_

StyleShift is a browser extension that injects local fonts and custom CSS into
web pages. This policy explains what data the extension handles.

## What StyleShift stores

All data stays **locally on your device**. Saved settings use the browser's
extension storage (`chrome.storage.local`). StyleShift does not run any servers and does
not have a backend that receives your data.

The extension stores:

- **Your per-site and global preferences** — which font stacks are active,
  whether styling is enabled, and the custom CSS you save. Hostnames identify
  your own settings and site drafts. They are never transmitted anywhere.
- **Fonts you upload** — stored as font data on your device so they can be
  re-applied on future visits. Uploaded fonts never leave your device.
- **Your font preview text** — stored on your device so your sample is available
  the next time you open the popup.
- **CSS drafts you move to the full editor** — held temporarily in browser
  memory (`chrome.storage.session`) for the transfer. The handoff expires after
  five minutes and is removed when the editor receives it. Backups include saved
  stylesheets only.

## Network requests

StyleShift makes no network requests at all. Every font it can apply is either
bundled with the extension or one you uploaded yourself, and both are injected
from local data. The site shortcut grid's brand icons are bundled with the
extension too, not loaded from a CDN.

StyleShift does **not**:

- Track your browsing history.
- Collect analytics or telemetry.
- Send your settings, custom CSS, the contents of pages you visit, or any
  personally identifiable information to the developer or any third party.

## Permissions

- **Host access (`<all_urls>`)** — required to inject your chosen fonts and CSS
  into the pages you enable. Styling is applied locally in your browser.
- **`storage` / `unlimitedStorage`** — to save your settings and uploaded fonts
  locally (fonts can be large, hence unlimited storage).
- **`scripting` / `activeTab`** — to (re)apply your styles to the current tab.
- **`fontSettings`** — to set Chrome's own minimum-font-size preference, if you use
  that control. This is a browser-wide preference, not a per-site one, and Chrome
  requires it to be granted at install rather than requested later.

## Contact

Questions about this policy? Email **amirmeimari@gmail.com**.
