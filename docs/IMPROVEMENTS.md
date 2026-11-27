# StyleShift improvement backlog

Start after the bug backlog. Work through this list in order. Check off each item after a Sol implementation agent demonstrates the baseline and verifies the improvement and a second Sol agent independently reviews and verifies it.

## P2

- [x] **I01 · Preview and summarize restore effects.** Show which sites, stylesheets, settings, and fonts restore will apply, skip, or remove. Disable confirmation during the operation.
- [x] **I02 · Add unpacked-extension smoke tests.** Cover popup dismissal, backup round-trips, overlapping site rules, and computed page styles using disposable test profiles and fixtures.

## P3

- [x] **I03 · Carry popup CSS drafts into the full editor.** Preserve both scopes during the popup-to-editor transition so users can continue editing.
- [x] **I04 · Reset the preview sample in one action.** After preview text persists, provide a way to restore the default sample.
- [x] **I05 · Clarify how the master switch affects minimum font size.** Explain that Chrome's browser-wide minimum remains active when the StyleShift master switch is off.
- [x] **I06 · Extend styling to same-origin iframes.** Apply relevant rules to the embedded document as well as the main document.
- [x] **I07 · Include the remaining bundled font license texts.** Package the upstream notices for the fonts that currently ship without them and update the README inventory.
