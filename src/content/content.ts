// Content script: the single place that reads StyleShift settings and applies
// them to a page. Extension pages (popup, editors) only write settings to
// chrome.storage and nudge this script - all styling logic lives in the shared
// modules imported below.

import {
  AUTO_ENABLE_ALL_SITES_KEY,
  CUSTOM_FONTS_STYLE_ID,
  CUSTOM_FONTS_KEY,
  CUSTOM_FONT_CHUNK_PREFIX,
  CUSTOM_FONT_INDEX_KEY,
  EDITABLE_SELECTOR,
  GLOBAL_CSS_KEY,
  GLOBAL_ENABLED_KEY,
  GLOBAL_FONT_STACK_KEY,
  GLOBAL_MONO_FONT_STACK_KEY,
  STYLESHEET_SELECTOR,
  TYPOGRAPHY_KEY,
  applySettings,
  customFontFaces,
  ensureSavedCSSOrder,
  ensureStyle,
  hasRemovedInjectedStyle,
  hostSettingsCandidates,
  hostSettingsKeyVariants,
  parseFontStack,
  removeInjectedStyles,
  serializeFontStack,
} from "@/shared/style-core";
import {
  readGlobalCSS,
  readGlobalEnabled,
  readGlobalFontStack,
  readGlobalMonoFontStack,
  readHostSettings,
  readTypography,
} from "@/shared/storage";
import { readCustomFonts } from "@/shared/custom-fonts";
import {
  BUILTIN_FONTS_STYLE_ID,
  BUILTIN_FONTS,
  builtinFontFaces,
} from "@/shared/builtin-fonts";
import { isReinjectMessage } from "@/shared/messages";

function getStylingHostname(): string {
  const top = window.top;
  if (top === window) return window.location.hostname;

  // A related frame can share the site's Window.origin even if its URL has
  // no hostname, as with about:blank. Reject opaque origins.
  const origin = window.origin;
  if (!top || origin === "null") return "";
  try {
    return origin === top.origin ? top.location.hostname : "";
  } catch {
    // Chrome denies access to the top-level origin from a cross-origin frame.
    return "";
  }
}

const hostname = getStylingHostname();

async function injectCustomFonts(generation: number): Promise<string[]> {
  try {
    const fonts = await readCustomFonts();
    if (generation !== applyGeneration) return [];
    // Passing an empty sheet removes the previous faces after the last font
    // is deleted; retaining it would keep the deleted family available.
    ensureStyle(CUSTOM_FONTS_STYLE_ID, customFontFaces(fonts));

    return Object.values(fonts).map((font) => font.name);
  } catch (error) {
    console.error("Error injecting custom fonts:", error);
    return [];
  }
}

let applyGeneration = 0;

async function loadAndApply() {
  const generation = ++applyGeneration;

  const globalEnabled = await readGlobalEnabled();

  if (generation !== applyGeneration) {
    return;
  }

  if (!globalEnabled) {
    removeInjectedStyles();
    return;
  }

  const [
    settings,
    globalFontStack,
    globalMonoFontStack,
    typography,
    globalCSS,
  ] = await Promise.all([
    readHostSettings(hostname),
    readGlobalFontStack(),
    readGlobalMonoFontStack(),
    readTypography(),
    readGlobalCSS(),
  ]);

  if (generation !== applyGeneration) {
    return;
  }

  settings.fontFamily = serializeFontStack(globalFontStack);
  settings.monoFontFamily = serializeFontStack(globalMonoFontStack);
  const customFontNames = await injectCustomFonts(generation);

  if (generation !== applyGeneration) {
    return;
  }

  const selectedNames = new Set(
    [
      ...parseFontStack(settings.fontFamily),
      ...parseFontStack(settings.monoFontFamily),
    ].map((name) => name.toLowerCase()),
  );
  // Page styles can use the same family names. Declare only the faces the
  // enabled stacks need, and let uploaded faces win over bundled namesakes.
  for (const name of customFontNames) selectedNames.delete(name.toLowerCase());
  const builtinFonts = settings.fontEnabled
    ? BUILTIN_FONTS.filter((font) => selectedNames.has(font.name.toLowerCase()))
    : [];
  ensureStyle(
    BUILTIN_FONTS_STYLE_ID,
    builtinFontFaces((path) => chrome.runtime.getURL(path), builtinFonts),
  );
  applySettings(
    settings,
    [...builtinFonts.map((font) => font.name), ...customFontNames],
    typography,
    globalCSS,
  );
}

let currentUrl = window.location.href;
let reapplyTimer: number | undefined;

function scheduleLoadAndApply(delay = 50) {
  window.clearTimeout(reapplyTimer);
  reapplyTimer = window.setTimeout(() => {
    reapplyTimer = undefined;
    loadAndApply();
  }, delay);
}

function watchUrlChanges() {
  const handlePossibleUrlChange = () => {
    if (window.location.href === currentUrl) {
      return;
    }

    currentUrl = window.location.href;
    scheduleLoadAndApply(25);
  };

  const scheduleUrlCheck = () => {
    queueMicrotask(handlePossibleUrlChange);
  };

  const wrapHistoryMethod = (methodName: "pushState" | "replaceState") => {
    const originalMethod = window.history[methodName];

    try {
      window.history[methodName] = function (
        this: History,
        ...args: Parameters<typeof history.pushState>
      ) {
        const result = originalMethod.apply(this, args);
        scheduleUrlCheck();
        return result;
      };
    } catch (error) {
      console.warn(`StyleShift could not watch history.${methodName}.`, error);
    }
  };

  // SPA navigations go through pushState/replaceState; back/forward through
  // popstate/hashchange. Together these cover client-side routing without the
  // cost of a forever-running polling interval.
  wrapHistoryMethod("pushState");
  wrapHistoryMethod("replaceState");

  window.addEventListener("popstate", scheduleUrlCheck);
  window.addEventListener("hashchange", scheduleUrlCheck);
}

function watchPageLifecycle() {
  window.addEventListener("pageshow", () => {
    scheduleLoadAndApply(25);
  });
  window.addEventListener("focus", () => {
    scheduleLoadAndApply(50);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      scheduleLoadAndApply(50);
    }
  });
}

function watchDynamicPageChanges() {
  const observer = new MutationObserver((mutations) => {
    if (
      mutations.some(({ target, type, addedNodes }) => {
        if (!target.isConnected) return false;
        if (type === "attributes") {
          return (
            target instanceof HTMLLinkElement &&
            target.matches(STYLESHEET_SELECTOR)
          );
        }
        return Array.from(addedNodes).some(
          (node) =>
            node instanceof Element &&
            node.isConnected &&
            (node.matches(STYLESHEET_SELECTOR) ||
              node.querySelector(STYLESHEET_SELECTOR)),
        );
      })
    ) {
      ensureSavedCSSOrder();
    }

    // A reapply is already queued - no need to inspect this batch, the pending
    // run will pick up the latest DOM state.
    if (reapplyTimer !== undefined) {
      return;
    }

    let needsReapply = false;

    for (const mutation of mutations) {
      if (mutation.type !== "childList") continue;

      // A root, head, or body appeared or was replaced, or an injected
      // sheet was removed. Reload to restore the saved CSS and font sheets.
      if (
        (mutation.target === document &&
          Array.from(mutation.addedNodes).includes(document.documentElement)) ||
        (mutation.target === document.documentElement &&
          [...mutation.addedNodes, ...mutation.removedNodes].some(
            (node) =>
              node instanceof HTMLHeadElement ||
              node instanceof HTMLBodyElement,
          )) ||
        Array.from(mutation.removedNodes).some(hasRemovedInjectedStyle)
      ) {
        needsReapply = true;
        break;
      }

      // New editable content appeared - it may need the form-text font rules.
      const addedEditable = Array.from(mutation.addedNodes).some((node) => {
        if (!(node instanceof HTMLElement)) {
          return false;
        }

        return (
          node.matches(EDITABLE_SELECTOR) ||
          Boolean(node.querySelector(EDITABLE_SELECTOR))
        );
      });

      if (addedEditable) {
        needsReapply = true;
        break;
      }
    }

    if (needsReapply) {
      scheduleLoadAndApply(100);
    }
  });

  // Keep watching when the page replaces the <html> element itself.
  observer.observe(document, {
    attributeFilter: ["rel"],
    childList: true,
    subtree: true,
  });
}

function handleSettingsChange(
  changes: Record<string, chrome.storage.StorageChange>,
  areaName: string,
) {
  if (areaName !== "local") {
    return;
  }

  const globalChange = changes[GLOBAL_ENABLED_KEY];
  if (globalChange?.newValue === false) {
    // Invalidate reads already in progress as well as removing current CSS.
    // Otherwise a slow font read can reinsert styles after this removal.
    ++applyGeneration;
    removeInjectedStyles();
    return;
  }

  const customFontsChanged =
    changes[CUSTOM_FONTS_KEY] ||
    changes[CUSTOM_FONT_INDEX_KEY] ||
    Object.keys(changes).some((key) =>
      key.startsWith(CUSTOM_FONT_CHUNK_PREFIX),
    );

  if (customFontsChanged) {
    scheduleLoadAndApply(0);
    return;
  }

  // A page on a subdomain (e.g. gist.github.com) can inherit its settings
  // from an ancestor domain's key (github.com) - react to a change on any
  // candidate in that chain, not just the exact hostname.
  const settingsChanged =
    globalChange ||
    changes[AUTO_ENABLE_ALL_SITES_KEY] ||
    changes[GLOBAL_FONT_STACK_KEY] ||
    changes[GLOBAL_MONO_FONT_STACK_KEY] ||
    changes[TYPOGRAPHY_KEY] ||
    changes[GLOBAL_CSS_KEY] ||
    hostSettingsCandidates(hostname)
      .flatMap(hostSettingsKeyVariants)
      .some((key) => changes[key]);

  if (settingsChanged) {
    scheduleLoadAndApply(0);
  }
}

if (hostname) {
  loadAndApply();
  watchDynamicPageChanges();
  watchUrlChanges();
  watchPageLifecycle();

  chrome.storage.onChanged.addListener(handleSettingsChange);
  chrome.runtime.onMessage.addListener((message) => {
    if (isReinjectMessage(message)) {
      scheduleLoadAndApply(0);
    }
  });
}
