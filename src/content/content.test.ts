// End-to-end check of the content script's apply loop against a stubbed
// chrome.*. It exists for two invariants in particular: switching a host's
// custom CSS off must leave the font rules alone, and a subdomain page must
// react to a settings change on the ancestor domain it inherits from. Both
// are easy to break and invisible until someone's page loses its font or
// stops picking up a parent domain's CSS.

import { beforeAll, describe, expect, it, vi } from "vitest";
import { BUILTIN_FONTS_STYLE_ID } from "@/shared/builtin-fonts";
import {
  CSS_STYLE_ID,
  FONT_STYLE_ID,
  GLOBAL_CSS_KEY,
  GLOBAL_CSS_STYLE_ID,
  GLOBAL_FONT_STACK_KEY,
  GLOBAL_MONO_FONT_STACK_KEY,
  CUSTOM_FONTS_KEY,
  CUSTOM_FONTS_STYLE_ID,
  CUSTOM_FONT_INDEX_KEY,
  GLOBAL_ENABLED_KEY,
} from "@/shared/style-core";
import { createChromeStub, stubChrome } from "@/shared/test-chrome";

const store: Record<string, unknown> = {};

const HOST = "localhost";

const styleText = (id: string) =>
  document.getElementById(id)?.textContent ?? "";

// The content script debounces reapplies through setTimeout.
const settle = () => new Promise((resolve) => setTimeout(resolve, 250));

describe("content script apply loop", () => {
  beforeAll(async () => {
    store[GLOBAL_FONT_STACK_KEY] = ["Inter"];
    store[GLOBAL_MONO_FONT_STACK_KEY] = ["JetBrains Mono"];
    store[HOST] = {
      fontFamily: "",
      monoFontFamily: "",
      fontEnabled: true,
      cssEnabled: true,
      customCSS: "body { background: #f0f0f0; }",
      includeSubdomains: true,
    };
    stubChrome(store);
    // Imported for its side effects: importing runs loadAndApply().
    await import("./content");
    await settle();
  });

  it("applies the font and the custom CSS", () => {
    expect(styleText(FONT_STYLE_ID)).toContain("Inter");
    expect(styleText(FONT_STYLE_ID)).toContain("JetBrains Mono");
    expect(styleText(CSS_STYLE_ID)).toContain("#f0f0f0");
  });

  it("leaves a page section with the saved CSS ID on an uncustomized page", async () => {
    const host = store[HOST];
    const section = document.createElement("section");
    section.id = CSS_STYLE_ID;
    section.textContent = "Page content";

    try {
      await chrome.storage.local.remove(HOST);
      await settle();
      document.body.append(section);
      window.dispatchEvent(new Event("focus"));
      await settle();
      expect(document.getElementById(CSS_STYLE_ID)).toBe(section);
      expect(section.textContent).toBe("Page content");
    } finally {
      section.remove();
      await chrome.storage.local.set({ [HOST]: host });
      await settle();
    }
  });

  it("applies and recovers its own sheet without taking ownership of the page's matching sheet", async () => {
    const authorStyle = document.createElement("style");
    authorStyle.id = CSS_STYLE_ID;
    const authorCSS = "body { background: blue; }";
    authorStyle.textContent = authorCSS;
    const savedCSS = "body { background: #f0f0f0; }";
    const findSavedSheet = () =>
      [...document.querySelectorAll("style")].find(
        (style) => style !== authorStyle && style.textContent === savedCSS,
      );
    const get = vi.spyOn(chrome.storage.local, "get");

    try {
      await chrome.storage.local.set({ [GLOBAL_ENABLED_KEY]: false });
      await settle();
      document.body.append(authorStyle);
      await chrome.storage.local.remove(GLOBAL_ENABLED_KEY);
      await vi.waitFor(() => expect(findSavedSheet()).toBeDefined());
      const savedSheet = findSavedSheet()!;
      expect(
        authorStyle.compareDocumentPosition(savedSheet) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(authorStyle.parentNode).toBe(document.body);
      expect(authorStyle.textContent).toBe(authorCSS);

      savedSheet.remove();
      await vi.waitFor(() => expect(findSavedSheet()).toBeDefined());
      expect(findSavedSheet()).not.toBe(savedSheet);
      expect(document.getElementById(CSS_STYLE_ID)).toBe(authorStyle);

      const wrapper = document.createElement("div");
      document.body.append(wrapper);
      wrapper.append(authorStyle);
      wrapper.remove();
      get.mockClear();
      await settle();
      expect(get).not.toHaveBeenCalled();

      document.body.append(authorStyle);
      await chrome.storage.local.set({ [GLOBAL_ENABLED_KEY]: false });
      await settle();
      expect(findSavedSheet()).toBeUndefined();
      expect(authorStyle.parentNode).toBe(document.body);
      expect(authorStyle.textContent).toBe(authorCSS);
    } finally {
      get.mockRestore();
      authorStyle.remove();
      await chrome.storage.local.remove(GLOBAL_ENABLED_KEY);
      await settle();
    }
  });

  it("declares only the bundled families used by the active font stacks", () => {
    const faces = styleText(BUILTIN_FONTS_STYLE_ID);
    expect(faces).toContain("font-family: 'Inter'");
    expect(faces).toContain("font-family: 'JetBrains Mono'");
    expect(faces).not.toContain("font-family: 'Roboto'");
  });

  it("removes bundled faces with site fonts off and leaves the page's own face", async () => {
    const pageFont = document.createElement("style");
    pageFont.textContent =
      "@font-face { font-family: Inter; src: local('Arial'); }";
    document.head.prepend(pageFont);
    const host = store[HOST];

    try {
      await chrome.storage.local.set({
        [HOST]: { ...(host as object), fontEnabled: false },
      });
      await settle();

      expect(document.getElementById(BUILTIN_FONTS_STYLE_ID)).toBeNull();
      expect(pageFont.isConnected).toBe(true);
      expect(pageFont.textContent).toContain("src: local('Arial')");
      expect(styleText(CSS_STYLE_ID)).toContain("#f0f0f0");
    } finally {
      pageFont.remove();
      await chrome.storage.local.set({ [HOST]: host });
      await settle();
    }

    expect(styleText(BUILTIN_FONTS_STYLE_ID)).toContain("font-family: 'Inter'");
  });

  it("drops only the CSS when cssEnabled is switched off", async () => {
    await chrome.storage.local.set({
      [HOST]: { ...(store[HOST] as object), cssEnabled: false },
    });
    await settle();

    expect(styleText(CSS_STYLE_ID)).toBe("");
    expect(styleText(FONT_STYLE_ID)).toContain("Inter");
    expect(styleText(FONT_STYLE_ID)).toContain("JetBrains Mono");
  });

  it("restores the CSS when it is switched back on, font untouched", async () => {
    const fontBefore = styleText(FONT_STYLE_ID);

    await chrome.storage.local.set({
      [HOST]: { ...(store[HOST] as object), cssEnabled: true },
    });
    await settle();

    expect(styleText(CSS_STYLE_ID)).toContain("#f0f0f0");
    expect(styleText(FONT_STYLE_ID)).toBe(fontBefore);
  });

  it("applies global CSS ahead of the per-host sheet and reacts to changes", async () => {
    await chrome.storage.local.set({
      [GLOBAL_CSS_KEY]: "html { background: black; }",
    });
    await settle();

    expect(styleText(GLOBAL_CSS_STYLE_ID)).toContain("background: black");
    const global = document.getElementById(GLOBAL_CSS_STYLE_ID);
    const perHost = document.getElementById(CSS_STYLE_ID);
    expect(
      global!.compareDocumentPosition(perHost!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it.each(["head", "body"] as const)(
    "keeps saved CSS after late %s stylesheets without reading settings again",
    async (location) => {
      const previousGlobalCSS = store[GLOBAL_CSS_KEY];
      await chrome.storage.local.set({
        [GLOBAL_CSS_KEY]: "body { background: red; }",
      });
      await settle();

      const global = document.getElementById(GLOBAL_CSS_STYLE_ID)!;
      const site = document.getElementById(CSS_STYLE_ID)!;
      const parent =
        location === "head" ? document.head : document.createElement("div");
      if (location === "body") document.body.append(parent);
      const lateStyle = document.createElement("style");
      const lateLink = document.createElement("link");
      lateLink.rel = "preload";
      lateLink.as = "style";
      lateLink.href = "data:text/css,body%20%7Bbackground%3Ablue%7D";
      const hasExpectedOrder = (author: Element) =>
        Boolean(
          author.compareDocumentPosition(global) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        ) &&
        Boolean(
          global.compareDocumentPosition(site) &
          Node.DOCUMENT_POSITION_FOLLOWING,
        );
      const get = vi.spyOn(chrome.storage.local, "get");

      try {
        lateStyle.textContent = "body { background: blue; }";
        parent.append(lateStyle);
        await vi.waitFor(() => expect(hasExpectedOrder(lateStyle)).toBe(true));
        expect(global.parentNode).toBe(document[location]);
        expect(site.parentNode).toBe(document[location]);

        // Append after the saved sheets so the link tests a later source order
        // even when the first stylesheet had to move them out of <head>.
        document[location].append(lateLink);
        await Promise.resolve();
        expect(hasExpectedOrder(lateLink)).toBe(false);
        lateLink.rel = "stylesheet";
        await vi.waitFor(() => expect(hasExpectedOrder(lateLink)).toBe(true));
        await settle();
        expect(get).not.toHaveBeenCalled();
      } finally {
        get.mockRestore();
        lateStyle.remove();
        lateLink.remove();
        if (location === "body") parent.remove();
        if (previousGlobalCSS === undefined) {
          await chrome.storage.local.remove(GLOBAL_CSS_KEY);
        } else {
          await chrome.storage.local.set({
            [GLOBAL_CSS_KEY]: previousGlobalCSS,
          });
        }
        await settle();
      }
    },
  );

  it("restores a saved CSS sheet that the page removes", async () => {
    const site = document.getElementById(CSS_STYLE_ID)!;
    site.remove();

    await vi.waitFor(() =>
      expect(styleText(CSS_STYLE_ID)).toBe(site.textContent),
    );
    expect(document.getElementById(CSS_STYLE_ID)).not.toBe(site);
  });

  it("keeps stylesheet recovery and ordering after the page replaces its root", async () => {
    const oldRoot = document.documentElement;
    const newRoot = document.createElement("html");
    const site = document.getElementById(CSS_STYLE_ID)!;
    const author = site.cloneNode(true) as HTMLStyleElement;
    author.textContent = "body { background: blue; }";
    const findSite = () =>
      [...document.querySelectorAll("style")].find(
        (style) => style.textContent === site.textContent,
      );

    try {
      newRoot.append(document.head, document.body);
      oldRoot.replaceWith(newRoot);
      await settle();
      expect(findSite()).toBe(site);

      site.remove();
      document.body.append(author);
      await vi.waitFor(() => expect(findSite()).toBeDefined());
      const restored = findSite()!;
      expect(restored).not.toBe(site);

      document.body.append(author);
      await vi.waitFor(() =>
        expect(author.compareDocumentPosition(restored)).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING,
        ),
      );

      await chrome.storage.local.set({ [GLOBAL_ENABLED_KEY]: false });
      await settle();
      expect(findSite()).toBeUndefined();
      expect(author.parentNode).toBe(document.body);
      expect(author.textContent).toBe("body { background: blue; }");
    } finally {
      author.remove();
      oldRoot.append(document.head, document.body);
      newRoot.replaceWith(oldRoot);
      await chrome.storage.local.remove(GLOBAL_ENABLED_KEY);
      await settle();
    }
  });

  it("restores saved CSS and fonts when a fresh root arrives after a gap", async () => {
    const oldRoot = document.documentElement;
    const newRoot = document.createElement("html");
    newRoot.append(
      document.createElement("head"),
      document.createElement("body"),
    );
    const savedCSS = styleText(CSS_STYLE_ID);
    const fontCSS = styleText(FONT_STYLE_ID);

    try {
      oldRoot.remove();
      await settle();
      document.append(newRoot);
      await vi.waitFor(() => {
        expect(styleText(CSS_STYLE_ID)).toBe(savedCSS);
        expect(styleText(FONT_STYLE_ID)).toBe(fontCSS);
      });
    } finally {
      newRoot.replaceWith(oldRoot);
      await settle();
    }
  });

  it("settles: no further reapply once nothing in storage is changing", async () => {
    // applySettings must be a DOM no-op when nothing changed - otherwise the
    // MutationObserver that watches for a removed injected style (to recover
    // from a page stripping it) sees its own relocation of that style as a
    // removal and reschedules forever. A real regression here would not fail
    // the assertions above (they check content after one fixed settle delay)
    // - it only shows up as reapply calls that never stop.
    await settle();
    const getSpy = vi.spyOn(chrome.storage.local, "get");
    const callsBefore = getSpy.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(getSpy.mock.calls.length).toBe(callsBefore);
    getSpy.mockRestore();
  });

  it("removes the uploaded font sheet when the last font is deleted", async () => {
    await chrome.storage.local.set({
      [CUSTOM_FONTS_KEY]: {
        one: {
          id: "one",
          name: "inter",
          data: "AA==",
          mimeType: "font/woff2",
          format: "woff2",
        },
      },
    });
    await settle();
    expect(styleText(CUSTOM_FONTS_STYLE_ID)).toContain("font-family: 'inter'");
    expect(styleText(BUILTIN_FONTS_STYLE_ID)).not.toContain(
      "font-family: 'Inter'",
    );
    expect(styleText(FONT_STYLE_ID)).toContain("Inter");
    await chrome.storage.local.remove(CUSTOM_FONTS_KEY);
    await settle();
    expect(document.getElementById(CUSTOM_FONTS_STYLE_ID)).toBeNull();
    expect(styleText(BUILTIN_FONTS_STYLE_ID)).toContain("font-family: 'Inter'");
  });

  it("cannot reinsert styles from an in-flight load after the master switch is disabled", async () => {
    const originalGet = createChromeStub(store).storage.local.get;
    let release: (() => void) | undefined;
    let blocked = false;
    const get = vi
      .spyOn(chrome.storage.local, "get")
      .mockImplementation(async (keys) => {
        if (keys === CUSTOM_FONT_INDEX_KEY && !blocked) {
          blocked = true;
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        }
        return originalGet(keys as string | string[] | null | undefined);
      });
    await chrome.storage.local.set({
      [CUSTOM_FONTS_KEY]: {
        one: {
          id: "one",
          name: "Pending Font",
          data: "AA==",
          mimeType: "font/woff2",
          format: "woff2",
        },
      },
    });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    await chrome.storage.local.set({ [GLOBAL_ENABLED_KEY]: false });
    release!();
    // Check before the MutationObserver's 100ms repair pass can hide a stale
    // load reinserting disabled styles for a visible frame.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.getElementById(FONT_STYLE_ID)).toBeNull();
    expect(document.getElementById(CUSTOM_FONTS_STYLE_ID)).toBeNull();
    expect(document.getElementById(BUILTIN_FONTS_STYLE_ID)).toBeNull();
    get.mockRestore();
    await chrome.storage.local.remove([GLOBAL_ENABLED_KEY, CUSTOM_FONTS_KEY]);
    await settle();
  });
});

describe("content script reacts to ancestor-domain settings", () => {
  it("reapplies a subdomain page when the parent domain's key changes", async () => {
    const subdomainStore: Record<string, unknown> = {
      [GLOBAL_FONT_STACK_KEY]: [],
      [GLOBAL_MONO_FONT_STACK_KEY]: [],
      "github.com": {
        fontFamily: "",
        monoFontFamily: "",
        fontEnabled: true,
        cssEnabled: true,
        customCSS: "body { background: #abcabc; }",
        includeSubdomains: true,
      },
    };

    Object.defineProperty(window, "location", {
      value: {
        ...window.location,
        hostname: "gist.github.com",
        href: "https://gist.github.com/",
      },
      configurable: true,
    });

    stubChrome(subdomainStore);
    vi.resetModules();
    await import("./content");
    await settle();

    expect(styleText(CSS_STYLE_ID)).toContain("#abcabc");

    await chrome.storage.local.set({
      "github.com": {
        ...(subdomainStore["github.com"] as object),
        customCSS: "body { background: #123123; }",
      },
    });
    await settle();

    expect(styleText(CSS_STYLE_ID)).toContain("#123123");
  });
});
