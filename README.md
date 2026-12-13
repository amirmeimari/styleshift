<div align="center">
  <img src="docs/store/v2.1.1/screenshot-01-1280x800.jpg" width="700" alt="StyleShift banner showing three ways to style the same page and highlighting support for 14 interface languages" />
</div>

<hr />

<div align="center">

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Manifest](https://img.shields.io/badge/manifest-v3-blue)](public/manifest.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-React-3178c6)](package.json)
[![Build](https://img.shields.io/badge/build-vite-646cff)](vite.config.ts)
[![Chrome Web Store](https://img.shields.io/badge/Chrome_Web_Store-Install-4285F4?logo=googlechrome&logoColor=white)](https://chromewebstore.google.com/detail/styleshift/mcaoegkknaepofhmlljnemngbkemmkea)

</div>

**StyleShift** is a Chrome extension that lets you customize fonts, typography, and CSS on websites. Build one ordered font stack that is shared across enabled sites, then control font and CSS enablement independently for each site. Pick bundled fonts, use locally available family names, or upload your own. No font, icon, or anything else is fetched from a remote host.

## Features

- **Ordered font pairing** 🔤 — choose a primary, secondary, and further fallbacks in CSS order. The stack is shared across enabled sites; the per-site switch decides where it is injected.
- **One-click site shortcuts** ⚡ — pre-activated toggles for 27 popular sites, ready to enable in one click, with icons bundled in the extension.
- **Code font** 🖋️ — pick one monospace font for code blocks; JetBrains Mono ships bundled (and is what the CSS editor itself uses).
- **Typography controls** 🔡 — line height, letter spacing, font weight, and an enlarge-only minimum font size (via Chrome's own `fontSettings` preference).
- **Custom CSS editor** 🎨 — CodeMirror-powered editor with CSS syntax highlighting, autocomplete, bracket matching, and inline error marks; format, save, remove, reset, and copy per site, with a per-site apply toggle. Also available full-size on the options page.
- **Global CSS** — one stylesheet applied on every site, independent of and layered under any per-site CSS.
- **Subdomain inheritance** — a site's settings automatically apply to its subdomains, with a per-site opt-out and a one-click reset back to inherited.
- **Settings export/import & site manager** 📦 — back up or move your settings as a JSON file, and view/edit/delete every site you've customized from the options page.
- **Persistent, per-hostname settings** 💾 — everything is stored in `chrome.storage.local` and re-applied automatically on page load/navigation.
- **Keyboard shortcut** ⌨️ — toggle fonts for the current site without opening the popup (`Alt+Shift+S` by default).
- **Separate controls** — the popup header toggles fonts for the current site. Settings contains the master StyleShift switch, while the CSS view keeps its own site/global CSS controls.
- **Dark mode** 🌓 — follows the OS by default, with a Light/Dark/System override in Settings.
- **Localized UI** 🌍 — the popup and options page support English, Spanish, French, German, Brazilian Portuguese, Polish, Russian, Greek, Arabic, Simplified Chinese, Traditional Chinese (Taiwan), Japanese, Korean, and Persian, including RTL layouts. StyleShift follows Chrome’s display language where supported, falls back to English, and remembers a language chosen in Settings.
- **Fully offline** 🔒 — all fonts and icons are bundled or user-supplied; the extension makes no network requests at all.

## Install

**[Get StyleShift on the Chrome Web Store](https://chromewebstore.google.com/detail/styleshift/mcaoegkknaepofhmlljnemngbkemmkea)**

## Quick Start (from source)

```bash
npm install
npm run build
```

Then load the extension in Chrome:

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `dist/` folder.
4. Pin StyleShift and click its icon on any site to start customizing fonts and CSS.

## Navigation and scope

The popup has three tabs: **Fonts** for the shared ordered font pairing, code font and typography; **CSS** for separate This site / All sites drafts; and **Library** for bundled and uploaded fonts. The gear opens preferences and management links. Manage sites opens the options page, whose sidebar contains Sites, Global CSS, Font library, Settings and About.

The secondary font supplies glyphs missing from the primary; fonts are not routed by language. Font and typography edits save automatically. CSS uses an explicit Save button. Drafts survive tab and scope navigation in the popup. **Open in a full-size editor** carries unsaved changes for both scopes into Options, where you can switch between Sites and Global CSS before saving or resetting each draft. The site draft stays with its original hostname. Closing the popup without opening the full editor ends its unsaved drafts.

Site font, site CSS and master StyleShift switches have distinct scopes. A site's own settings override inherited settings; resetting a site restores inheritance. The font stack and code font remain shared across enabled sites. Chrome's browser-wide minimum font size stays active when the StyleShift master switch is off.

StyleShift applies saved fonts, typography, and CSS to the main page and iframes that share its origin, including `about:blank`, `srcdoc`, and `blob:` documents. Cross-origin and opaque iframes retain their own styles.

<div align="center">
  <img src="docs/store/v2.0.3/screenshot-02-1280x800.jpg" width="700" alt="StyleShift Fonts tab pairing Inter with Vazirmatn and previewing English and Persian text" />
</div>

## Tech Stack

- **React + TypeScript + Vite** — popup, settings, and editor pages.
- **Chrome Extension Manifest V3** — `activeTab`, `scripting`, `storage`, `unlimitedStorage`, `fontSettings` permissions, `<all_urls>` host permission.
- **Tailwind CSS** — UI styling.
- **Vitest** — unit tests.

## Project Structure

```
src/
  popup/          Popup UI — ordered font pairing, typography, CSS, and library
  options/        Options page — sites, global CSS, font library, preferences, backup
  css-editor/      CodeMirror-powered CSS editor, shared by the popup and options page
  content/         Content script — reads storage, injects font/CSS on load
  background/      Service worker — triggers re-injection, handles the keyboard shortcut
  shared/          Storage schema, injection logic, font catalogs, i18n, theme, backup
scripts/build-extension.mjs   Build step for the content script & service worker
public/manifest.json          Extension manifest
```

## Development

```bash
npm run dev      # Vite dev server for the popup/editor/settings pages
npm run build    # Production build -> dist/
npm run package  # Build + zip an upload-ready release/styleshift.zip
npm run test     # Run unit tests with Vitest
npm run lint     # ESLint
npm run format   # Prettier
```

Run `npm run test:smoke` to build `dist/` and test the unpacked extension in
headless Chrome. The smoke test requires a recent desktop Chrome with the
`Extensions.loadUnpacked` and `Extensions.triggerAction` DevTools commands
(verified with Chrome 158) and OpenSSL with `req -addext` support. Set
`CHROME_BIN` to the full executable path to use a specific installation.

The run opens and dismisses the real action popup, checks that the latest
preview edit survives reopening, and exports and restores a settings file
through the options UI. It checks computed colors, font family, and line height
for overlapping Google and Gmail rules using local HTTPS fixtures. It also
checks live changes, bundled font loading, and master-switch behavior across
same-origin, cross-origin, and sandboxed frames. Chrome uses a temporary
profile, download directory, and loopback certificate for each run. The smoke
test is separate from `npm test`.

See [PRIVACY.md](PRIVACY.md) for the privacy policy — no data leaves your
device.

## Storage Schema

Settings are stored in `chrome.storage.local`. Shared stacks use reserved keys and determine both popup selection and page styling. When those keys are absent, text keeps the website's font and code uses JetBrains Mono; an explicitly empty stack disables its override. Legacy hostname font fields remain stored for backup compatibility but do not select or populate a shared stack. Older backup imports follow the same rules: Merge keeps shared keys omitted from the file, while Replace removes them and restores these defaults.

```json
{
  "__styleshift_font_stack__": ["Inter", "Roboto"],
  "__styleshift_mono_font_stack__": ["JetBrains Mono"],
  "example.com": {
    "fontFamily": "'Roboto', sans-serif",
    "monoFontFamily": "'JetBrains Mono'",
    "fontEnabled": true,
    "cssEnabled": true,
    "customCSS": "body { background: #000; }",
    "includeSubdomains": true
  }
}
```

## Contributing

Issues and pull requests are welcome — bug fixes, new pre-activated sites, translations, or general cleanup.

## Author

**Amir Meimari** — [amirmeimari@gmail.com](mailto:amirmeimari@gmail.com)

## License

Distributed under the MIT License. See [LICENSE](LICENSE) for more information.

### Bundled fonts

The bundled fonts are licensed under the SIL Open Font License 1.1. The
extension ZIP includes each copyright notice and license alongside the font files.

| Font | Bundled version | Packaged notice | Upstream source |
| --- | --- | --- | --- |
| Inter | 4.001 | [Inter-OFL.txt](public/fonts/library/Inter-OFL.txt) | [Inter license](https://github.com/rsms/inter/blob/66647c0bbbe41a850d79d9c76fb13add3378940f/LICENSE.txt) |
| JetBrains Mono | 2.304 | [JetBrainsMono-OFL.txt](public/fonts/library/JetBrainsMono-OFL.txt) | [JetBrains Mono license](https://github.com/JetBrains/JetBrainsMono/blob/v2.304/OFL.txt) |
| Lato | 1.104 | [Lato-OFL.txt](public/fonts/library/Lato-OFL.txt) | [Version 1.104 notice](https://github.com/google/fonts/blob/90abd17b4f97671435798b6147b698aa9087612f/ofl/lato/FONTLOG.txt), [OFL text](https://github.com/google/fonts/blob/90abd17b4f97671435798b6147b698aa9087612f/ofl/lato/OFL.txt) |
| Nunito Sans | 3.101 | [NunitoSans-OFL.txt](public/fonts/ui/NunitoSans-OFL.txt) | [Nunito Sans license](https://github.com/googlefonts/NunitoSans/blob/058bd7a2f33d6ad5ef1df985b3db403622016a8c/OFL.txt) |
| Open Sans | 3.003 | [OpenSans-OFL.txt](public/fonts/library/OpenSans-OFL.txt) | [Open Sans license](https://github.com/googlefonts/opensans/blob/bd7e37632246368c60fdcbd374dbf9bad11969b6/OFL.txt) |
| Poppins | 4.004 | [Poppins-OFL.txt](public/fonts/library/Poppins-OFL.txt) | [Google Fonts Poppins license](https://github.com/google/fonts/blob/7dc16b7de42db624b902f2292b68ed9e489e5053/ofl/poppins/OFL.txt) |
| Roboto | 3.015 | [Roboto-OFL.txt](public/fonts/library/Roboto-OFL.txt) | [Roboto Classic v3.015 license](https://github.com/googlefonts/roboto-3-classic/blob/91d5d3e5b81efa04a77925cc609fdcdd7ee663d1/OFL.txt) |
| Vazirmatn | 33.003 | [Vazirmatn-OFL.txt](public/fonts/ui/Vazirmatn-OFL.txt) | [Vazirmatn license](https://github.com/rastikerdar/vazirmatn/blob/14f8686945b97ac535bdb144a7c3794431d894d2/OFL.txt) |
