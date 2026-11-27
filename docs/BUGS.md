# StyleShift bug backlog

Work through this list in order. Check off each item after a Sol implementation agent reproduces and fixes it and a second Sol agent independently reviews and verifies the fix.

## P1

- [x] **B01 · CSS truncates on backup restore.** Save 104,575 characters of valid Global CSS, export, and merge the download. Restore silently keeps 100,000 characters and cuts off the final rule. Check per-site CSS too. `src/shared/backup.ts`

## P2

- [x] **B02 · Some accepted fonts cannot round-trip through a full backup.** Upload the 23,278,008-byte `Arial Unicode.ttf`, export with fonts, and restore. Import drops the font and Replace erases the installed copy. `src/shared/backup.ts`, `src/shared/backup-storage.ts`
- [x] **B03 · Toggling a child site's fonts drops inherited CSS.** Save CSS on a parent that includes its subdomains. Open a child and flip Site fonts. The child gets an empty CSS record and loses inherited styling. `src/popup/App.tsx`, `src/shared/storage.ts`
- [x] **B04 · Google Quick-enable can overwrite an explicit Gmail setting.** Turn Site fonts off on Gmail, then toggle the Google shortcut off and on. Gmail's saved rule turns on while its shortcut still shows off. Also check header-to-shortcut state on Gmail. `src/popup/App.tsx`
- [x] **B05 · Bundled font faces override sites with Site fonts off.** Load a fixture that defines its own Inter. StyleShift's face wins without site fonts enabled and survives turning off the master switch until reload. `src/content/content.ts`, `src/shared/style-core.ts`
- [x] **B06 · CSS Format changes a valid selector.** Save `#test/**/.sample` on an element with both attributes. Format inserts whitespace after the comment and changes matching. `src/css-editor/format-css.ts`
- [x] **B07 · Opening the full editor can discard a draft without warning.** Edit This site, switch to All sites, then open the full editor. The popup closes and loses the site draft. Check both scope directions. `src/popup/App.tsx`
- [x] **B08 · Preview text resets when the popup closes.** Replace Edit preview text, dismiss the popup, and reopen to find the default sample. `src/popup/App.tsx`
- [x] **B09 · Auto-enable leaves the current site switch stale.** On a fresh non-preset site with a shared font selected, turn on Auto-enable on all sites. The font applies while the site switch shows off. The next click persists an unintended on rule. `src/popup/App.tsx`
- [x] **B10 · Code font detection misses code and catches prose.** With Inter and JetBrains Mono set, `div.code-block[role=code]` uses Inter. With only a code font, ordinary `.highlighted` prose becomes monospace. `src/shared/style-core.ts`
- [x] **B11 · Keyboard entry into Typography skips its controls.** Open Typography with Space. Focus drops to the body, and Tab skips to Reset typography to defaults. `src/popup/App.tsx`
- [x] **B12 · Packaging deletes previous releases.** In a disposable copy, place a prior ZIP and an unrelated file in `release/`, then run `npm run package`. Both disappear. `scripts/package-extension.mjs`

## P3

- [x] **B13 · IPv6 site rules are invisible and fail backup round-trips.** Enable a rule for `http://[::1]:<port>/` from the popup. Options omits it and rejects it in Add site. Export includes it, import drops it, and Replace leaves the original record behind. `src/shared/backup.ts`, `src/shared/backup-storage.ts`, `src/options/OptionsApp.tsx`
- [x] **B14 · Trailing-dot hostname rules never apply.** On `http://localhost.:<port>/`, turn Site fonts on. The popup saves `localhost.` while rule lookup strips the dot. The page stays unchanged and the switch resets on reopening. `src/popup/App.tsx`, `src/shared/style-core.ts`
- [x] **B15 · A late website stylesheet can override saved CSS.** Save a paragraph color rule, then append a website rule of equal specificity. The late rule wins while StyleShift's rule remains present. `src/shared/style-core.ts`, `src/content/content.ts`
- [x] **B16 · Import can hide its own success message.** Leave a site CSS editor open, go to Settings, and import. The heading switches to Your sites while the URL stays `?view=settings`. `src/options/OptionsApp.tsx`
- [x] **B17 · A matching style ID can remove a page element.** Load an uncustomized fixture with a page-owned `<section id="styleshift-css">`. StyleShift removes the section. `src/shared/style-core.ts`
- [x] **B18 · Replacing the document root breaks stylesheet recovery.** Replace `<html>` and remove the injected sheet. Recovery works on the unchanged-root control and fails after replacement. `src/content/content.ts`
