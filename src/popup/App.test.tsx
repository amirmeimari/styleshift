import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { App } from "./App";
import { OptionsApp } from "@/options/OptionsApp";
import { createChromeStub } from "@/shared/test-chrome";
import {
  AUTO_ENABLE_ALL_SITES_KEY,
  DEFAULT_SETTINGS,
  GLOBAL_CSS_KEY,
  GLOBAL_ENABLED_KEY,
  GLOBAL_FONT_STACK_KEY,
  TYPOGRAPHY_KEY,
} from "@/shared/style-core";
import {
  DEFAULT_PREVIEW_TEXT,
  PREVIEW_TEXT_KEY,
  readHostSettings,
  updateHostSettings,
} from "@/shared/storage";
import { translate } from "@/shared/i18n/translations";
import { localeDir, type LocaleCode } from "@/shared/i18n/locales";

const previewSettings = vi.hoisted(() => ({
  locale: "en" as LocaleCode,
  theme: "light" as "light" | "dark",
}));

vi.mock("@/shared/i18n/use-i18n", () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) =>
      translate(previewSettings.locale, key, vars),
    dir: localeDir(previewSettings.locale),
    locale: previewSettings.locale,
    setLocale: vi.fn(),
  }),
}));
vi.mock("@/shared/theme-provider", () => ({
  useTheme: () => ({ theme: previewSettings.theme, setTheme: vi.fn() }),
}));
vi.mock("@/css-editor/css-editor", () => ({
  CssEditor: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (value: string) => void;
    ariaLabel: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
let store: Record<string, unknown>;
let activeTabUrl: string;
beforeEach(() => {
  previewSettings.locale = "en";
  previewSettings.theme = "light";
  activeTabUrl = "https://child.example.com/";
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  store = {
    [GLOBAL_FONT_STACK_KEY]: ["Inter"],
    "example.com": {
      ...DEFAULT_SETTINGS,
      fontEnabled: true,
      cssEnabled: false,
      customCSS: "parent CSS",
    },
  };
  vi.stubGlobal("chrome", {
    ...createChromeStub(store),
    tabs: {
      query: async () => [{ id: 1, url: activeTabUrl }],
      sendMessage: async () => {},
      create: vi.fn(),
    },
  });
  Element.prototype.scrollTo = vi.fn();
});

it("moves keyboard focus into Typography and restores it when returning", async () => {
  render(<App />);
  await screen.findByText("child.example.com");

  const typographyButton = screen.getByRole("button", { name: /^Typography/ });
  typographyButton.focus();
  // A native button click from keyboard activation has a click count of zero.
  fireEvent.click(typographyButton, { detail: 0 });

  const backButton = screen.getByRole("button", { name: "Fonts" });
  expect(document.activeElement).toBe(backButton);

  fireEvent.click(backButton, { detail: 0 });
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: /^Typography/ }),
  );
});

it("explains and shows the browser minimum while StyleShift is off", async () => {
  store[GLOBAL_ENABLED_KEY] = false;
  store[TYPOGRAPHY_KEY] = { minFontSize: 20 };
  render(<App />);

  fireEvent.click(await screen.findByRole("button", { name: /^Typography/ }));
  const minimum = screen.getByRole<HTMLInputElement>("slider", {
    name: "Minimum font size",
    description: /on all sites, even when the StyleShift master switch is off/,
  });

  expect(minimum.value).toBe("20");
  expect(minimum.disabled).toBe(false);
});

it("saves a site font rule on a trailing-dot URL and reopens with it enabled", async () => {
  vi.stubGlobal("chrome", {
    ...chrome,
    tabs: {
      ...chrome.tabs,
      query: async () => [{ id: 1, url: "http://localhost.:3210/" }],
    },
  });
  const firstPopup = render(<App />);
  const siteFonts = await screen.findByRole("switch", { name: "Site fonts" });
  expect(siteFonts.getAttribute("aria-checked")).toBe("false");
  fireEvent.click(siteFonts);
  await waitFor(() =>
    expect(siteFonts.getAttribute("aria-checked")).toBe("true"),
  );
  firstPopup.unmount();

  render(<App />);
  expect(
    (await screen.findByRole("switch", { name: "Site fonts" })).getAttribute(
      "aria-checked",
    ),
  ).toBe("true");
  expect(store.localhost).toMatchObject({ fontEnabled: true });
  expect(store["localhost."]).toBeUndefined();
});

it.each(
  (["en", "fa", "ar"] as const).flatMap((locale) =>
    (["light", "dark"] as const).map((theme) => ({ locale, theme })),
  ),
)(
  "keeps the editable preview and ordered fonts across both Fonts views in $theme $locale",
  async ({ locale, theme }) => {
    previewSettings.locale = locale;
    previewSettings.theme = theme;
    store[GLOBAL_FONT_STACK_KEY] = ["Inter", "Vazirmatn", "Exact Local Family"];
    const originalStore = structuredClone(store);
    render(<App />);
    await screen.findByText("child.example.com");

    const expectPreview = (value: string) => {
      const preview = screen.getByRole<HTMLTextAreaElement>("textbox", {
        name: translate(locale, "popup.preview"),
      });
      expect(preview.value).toBe(value);
      expect(preview.closest("main")?.dir).toBe(localeDir(locale));
      expect(preview.dir).toBe("auto");
      expect(preview.classList.contains("text-start")).toBe(true);
      expect(preview.style.fontFamily).toBe(
        'Inter, Vazirmatn, "Exact Local Family"',
      );
      return preview;
    };
    const preview = expectPreview("The web, your way.");
    const sample = "سلام دنیا\n你好，世界！\nHello, world.";
    fireEvent.change(preview, { target: { value: sample } });
    expectPreview(sample);
    const rowSamples = screen.getAllByText("Aa");
    expect(rowSamples).toHaveLength(3);
    for (const specimen of rowSamples) {
      expect(specimen.dir).toBe("auto");
      expect(specimen.getAttribute("aria-hidden")).toBe("true");
    }
    fireEvent.click(
      screen.getByRole("button", {
        name: new RegExp(`^${translate(locale, "popup.typography")}`),
      }),
    );
    expectPreview(sample);
    expect(store).toEqual({ ...originalStore, [PREVIEW_TEXT_KEY]: sample });
  },
);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  ["multilingual", "سلام دنیا\n你好，世界！\nHello, world."],
  ["empty", ""],
])("restores the latest %s preview after reopening", async (_, sample) => {
  const popup = render(<App />);
  const preview = await screen.findByRole<HTMLTextAreaElement>("textbox", {
    name: "Edit preview text",
  });
  expect(preview.value).toBe("The web, your way.");
  fireEvent.change(preview, { target: { value: "First edit" } });
  fireEvent.change(preview, { target: { value: sample } });
  popup.unmount();

  render(<App />);
  expect(
    (
      await screen.findByRole<HTMLTextAreaElement>("textbox", {
        name: "Edit preview text",
      })
    ).value,
  ).toBe(sample);
});

it.each([
  { view: "Fonts", locale: "en", sample: "My original sample" },
  { view: "Typography", locale: "fa", sample: "" },
] as const)(
  "resets saved preview text from $view in $locale and keeps focus",
  async ({ view, locale, sample }) => {
    previewSettings.locale = locale;
    store[PREVIEW_TEXT_KEY] = sample;
    const popup = render(<App />);
    const previewName = translate(locale, "popup.preview");
    const preview = () =>
      screen.getByRole<HTMLTextAreaElement>("textbox", { name: previewName });
    await screen.findByRole("textbox", { name: previewName });

    if (view === "Typography") {
      fireEvent.click(
        screen.getByRole("button", {
          name: new RegExp(`^${translate(locale, "popup.typography")}`),
        }),
      );
    }
    expect(preview().value).toBe(sample);
    const reset = screen.getByRole("button", {
      name: locale === "fa" ? "بازنشانی متن پیش‌نمایش" : "Reset preview text",
    });
    reset.focus();
    fireEvent.click(reset, { detail: 0 });
    expect(preview().value).toBe(DEFAULT_PREVIEW_TEXT);
    expect(document.activeElement).toBe(reset);
    expect(store[PREVIEW_TEXT_KEY]).toBe(DEFAULT_PREVIEW_TEXT);
    popup.unmount();

    render(<App />);
    await screen.findByRole("textbox", { name: previewName });
    expect(preview().value).toBe(DEFAULT_PREVIEW_TEXT);
  },
);

it("shows the preview save error and allows reset to be retried", async () => {
  store[PREVIEW_TEXT_KEY] = "My original sample";
  vi.spyOn(chrome.storage.local, "set").mockRejectedValueOnce(
    new Error("Storage failure"),
  );
  render(<App />);
  const reset = await screen.findByRole("button", {
    name: "Reset preview text",
  });
  fireEvent.click(reset);

  expect((await screen.findByRole("alert")).textContent).toBe(
    translate("en", "settings.saveError"),
  );
  expect(store[PREVIEW_TEXT_KEY]).toBe("My original sample");
  fireEvent.click(reset);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(store[PREVIEW_TEXT_KEY]).toBe(DEFAULT_PREVIEW_TEXT);
});

it.each(
  ["child.example.com", "_child.example.com"].flatMap((hostname) => [
    {
      hostname,
      destination: "All sites",
      siteDraft: "",
      globalDraft: "draft global CSS",
    },
    {
      hostname,
      destination: "This site",
      siteDraft: "draft site CSS",
      globalDraft: "",
    },
  ]),
)(
  "carries both popup drafts for $hostname into the $destination editor",
  async ({ hostname, destination, siteDraft, globalDraft }) => {
    activeTabUrl = `https://${hostname}/`;
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    store[GLOBAL_CSS_KEY] = "saved global CSS";
    const popup = render(<App />);
    await screen.findByText(hostname);
    fireEvent.click(screen.getByRole("tab", { name: "CSS" }));

    fireEvent.change(
      await screen.findByRole("textbox", { name: "This site" }),
      {
        target: { value: siteDraft },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "All sites" }));
    fireEvent.change(
      await screen.findByRole("textbox", { name: "All sites" }),
      {
        target: { value: globalDraft },
      },
    );
    if (destination === "This site") {
      fireEvent.click(screen.getByRole("button", { name: "This site •" }));
    }
    fireEvent.click(
      screen.getByRole("button", { name: "Open in a full-size editor" }),
    );

    const create = vi.mocked(chrome.tabs.create);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    const { pathname, search, hash } = new URL(create.mock.calls[0][0].url!);
    expect(search).toBe(
      destination === "This site" ? `?host=${hostname}` : "?css=global",
    );
    expect(hash).toMatch(/^#css-draft=[0-9a-f-]{36}$/);
    expect(await chrome.storage.session.get(null)).toHaveProperty(
      [`__styleshiftCssDraft:${hash.slice("#css-draft=".length)}`],
      expect.objectContaining({
        site: { host: hostname, css: siteDraft },
        global: globalDraft,
      }),
    );
    popup.unmount();
    window.history.replaceState({}, "", pathname + search + hash);

    render(<OptionsApp />);
    const expectSite = async () =>
      expect(
        (
          await screen.findByRole<HTMLTextAreaElement>("textbox", {
            name: `This site: ${hostname}`,
          })
        ).value,
      ).toBe(siteDraft);
    const expectGlobal = async () =>
      expect(
        (
          await screen.findByRole<HTMLTextAreaElement>("textbox", {
            name: "Global CSS",
          })
        ).value,
      ).toBe(globalDraft);
    if (destination === "This site") {
      await expectSite();
      fireEvent.click(screen.getByRole("button", { name: "Global CSS" }));
      await expectGlobal();
    } else {
      await expectGlobal();
      fireEvent.click(screen.getByRole("button", { name: "Sites" }));
      await expectSite();
    }

    expect(store[hostname]).toBeUndefined();
    expect(store[GLOBAL_CSS_KEY]).toBe("saved global CSS");
    expect(confirm).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("");
    expect(await chrome.storage.session.get(null)).toEqual({});

    if (destination === "All sites") {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() =>
        expect(store[hostname]).toMatchObject({ customCSS: "" }),
      );
      expect(store["example.com"]).toMatchObject({ customCSS: "parent CSS" });
      fireEvent.click(screen.getByRole("button", { name: "Global CSS" }));
      await expectGlobal();
      fireEvent.click(screen.getByRole("button", { name: "Reset" }));
      expect(
        screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Global CSS" })
          .value,
      ).toBe("saved global CSS");
      expect(store[GLOBAL_CSS_KEY]).toBe("saved global CSS");
    }
  },
);

it.each(["session storage", "tab creation"])(
  "keeps the popup draft when %s fails",
  async (failure) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    if (failure === "session storage") {
      vi.spyOn(chrome.storage.session, "set").mockRejectedValueOnce(
        new Error("storage is unavailable"),
      );
    } else {
      vi.mocked(chrome.tabs.create).mockRejectedValueOnce(
        new Error("could not create tab"),
      );
    }
    render(<App />);
    await screen.findByText("child.example.com");
    fireEvent.click(screen.getByRole("tab", { name: "CSS" }));
    const editor = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "This site",
    });
    fireEvent.change(editor, { target: { value: "try the handoff again" } });
    const open = screen.getByRole("button", {
      name: "Open in a full-size editor",
    });
    fireEvent.click(open);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not open the full editor. Try again.",
    );
    expect(editor.value).toBe("try the handoff again");
    expect(store["child.example.com"]).toBeUndefined();
    expect(chrome.tabs.create).toHaveBeenCalledTimes(
      failure === "session storage" ? 0 : 1,
    );
    expect(await chrome.storage.session.get(null)).toEqual({});

    fireEvent.click(open);
    await waitFor(() =>
      expect(chrome.tabs.create).toHaveBeenCalledTimes(
        failure === "session storage" ? 1 : 2,
      ),
    );
  },
);

it("opens a clean full editor directly without touching session storage", async () => {
  const read = vi.spyOn(chrome.storage.session, "get");
  const write = vi.spyOn(chrome.storage.session, "set");
  render(<App />);
  await screen.findByText("child.example.com");
  fireEvent.click(screen.getByRole("tab", { name: "CSS" }));
  fireEvent.click(
    screen.getByRole("button", { name: "Open in a full-size editor" }),
  );
  expect(chrome.tabs.create).toHaveBeenCalledWith({
    url: "chrome-extension://test/options.html?host=child.example.com",
  });
  expect(read).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it("keeps inheriting CSS after toggling the child site's fonts", async () => {
  const popup = render(<App />);
  await screen.findByText("child.example.com");
  fireEvent.click(screen.getByRole("switch", { name: "Site fonts" }));
  await waitFor(() => expect(store["child.example.com"]).toBeDefined());
  fireEvent.click(screen.getByRole("tab", { name: "CSS" }));
  const editor = await screen.findByRole<HTMLTextAreaElement>("textbox", {
    name: "This site",
  });
  expect(editor.value).toBe("parent CSS");
  expect(screen.getByText(/Inherited from example\.com/i)).toBeDefined();
  expect(
    screen
      .getByRole("switch", { name: "Apply site CSS" })
      .getAttribute("aria-checked"),
  ).toBe("false");
  expect(await readHostSettings("child.example.com")).toMatchObject({
    fontEnabled: false,
    cssEnabled: false,
    customCSS: "parent CSS",
  });

  popup.unmount();
  await updateHostSettings("example.com", {
    ...DEFAULT_SETTINGS,
    fontEnabled: true,
    customCSS: "updated parent CSS",
  });
  expect(await readHostSettings("child.example.com")).toMatchObject({
    fontEnabled: false,
    cssEnabled: true,
    customCSS: "updated parent CSS",
  });
  render(<App />);
  await screen.findByText("child.example.com");
  fireEvent.click(screen.getByRole("tab", { name: "CSS" }));
  expect(
    (
      await screen.findByRole<HTMLTextAreaElement>("textbox", {
        name: "This site",
      })
    ).value,
  ).toBe("updated parent CSS");
});

async function renderGmailPopup() {
  vi.stubGlobal("chrome", {
    ...createChromeStub(store),
    tabs: {
      query: async () => [{ id: 1, url: "https://mail.google.com/" }],
      sendMessage: async () => {},
    },
  });
  render(<App />);
  await screen.findByText("mail.google.com");
  fireEvent.click(screen.getByText("Quick-enable popular sites"));
  return {
    siteFonts: screen.getByRole("switch", { name: "Site fonts" }),
    google: screen.getByRole("button", { name: "Google" }),
    gmail: screen.getByRole("button", { name: "Gmail" }),
  };
}

it("keeps the explicit Gmail override when toggling the Google preset", async () => {
  const override = { ...DEFAULT_SETTINGS, fontEnabled: false };
  store["mail.google.com"] = override;
  const { siteFonts, google, gmail } = await renderGmailPopup();
  const reinject = vi.spyOn(chrome.tabs, "sendMessage");
  const write = vi.spyOn(chrome.storage.local, "set");
  fireEvent.click(google);
  await waitFor(() => expect(reinject).toHaveBeenCalledTimes(1));
  expect(google.getAttribute("aria-pressed")).toBe("false");
  fireEvent.click(google);
  await waitFor(() => expect(reinject).toHaveBeenCalledTimes(2));

  expect(google.getAttribute("aria-pressed")).toBe("true");
  expect(store["mail.google.com"]).toEqual(override);
  expect(write.mock.calls.map(([items]) => Object.keys(items))).toEqual([
    ["google.com"],
    ["google.com"],
  ]);
  expect(siteFonts.getAttribute("aria-checked")).toBe("false");
  expect(gmail.getAttribute("aria-pressed")).toBe("false");
});

it("updates only the Gmail preset after turning off fonts for Gmail itself", async () => {
  const { siteFonts, google, gmail } = await renderGmailPopup();
  fireEvent.click(siteFonts);
  await waitFor(() => expect(gmail.getAttribute("aria-pressed")).toBe("false"));
  expect(google.getAttribute("aria-pressed")).toBe("true");
  expect(store["google.com"]).toBeUndefined();
});

it("updates Gmail's inherited state when the Google preset changes", async () => {
  const { siteFonts, google, gmail } = await renderGmailPopup();
  const reinject = vi.spyOn(chrome.tabs, "sendMessage");
  fireEvent.click(google);
  await waitFor(() => expect(reinject).toHaveBeenCalledTimes(1));
  expect(gmail.getAttribute("aria-pressed")).toBe("false");
  expect(google.getAttribute("aria-pressed")).toBe("false");
  expect(siteFonts.getAttribute("aria-checked")).toBe("false");
  expect(store["mail.google.com"]).toBeUndefined();
});

function holdGmailRead(position: number, googleEnabled: boolean) {
  const get = chrome.storage.local.get.bind(chrome.storage.local);
  let gmailReads = 0;
  let release: (() => void) | undefined;
  vi.spyOn(chrome.storage.local, "get").mockImplementation(async (keys) => {
    const snapshot = await get(keys);
    if (
      Array.isArray(keys) &&
      keys[0] === "mail.google.com" &&
      (store["google.com"] as typeof DEFAULT_SETTINGS).fontEnabled ===
        googleEnabled &&
      ++gmailReads === position
    ) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return snapshot;
  });
  return async () => {
    await waitFor(() => expect(release).toBeDefined());
    return release!;
  };
}

it.each([
  { read: "preset", position: 1 },
  { read: "active site", position: 2 },
])(
  "orders the Gmail shortcut after a delayed Google $read read",
  async ({ position }) => {
    store["google.com"] = { ...DEFAULT_SETTINGS, fontEnabled: true };
    const { siteFonts, google, gmail } = await renderGmailPopup();
    const reinject = vi.spyOn(chrome.tabs, "sendMessage");
    const waitForRead = holdGmailRead(position, false);

    fireEvent.click(google);
    const release = await waitForRead();
    await act(async () => {
      fireEvent.click(gmail);
    });
    const gmailWhileBlocked = store["mail.google.com"];
    release();
    await waitFor(() => expect(reinject).toHaveBeenCalledTimes(2));

    expect(gmailWhileBlocked).toBeUndefined();
    expect(store["mail.google.com"]).toMatchObject({ fontEnabled: true });
    expect(google.getAttribute("aria-pressed")).toBe("false");
    expect(gmail.getAttribute("aria-pressed")).toBe("true");
    expect(siteFonts.getAttribute("aria-checked")).toBe("true");
  },
);

it.each(["header toggle", "reset"])(
  "orders Gmail's %s after a delayed Google active-site read",
  async (action) => {
    store["google.com"] = { ...DEFAULT_SETTINGS, fontEnabled: false };
    const override = { ...DEFAULT_SETTINGS, fontEnabled: false };
    store["mail.google.com"] = override;
    const { siteFonts, google } = await renderGmailPopup();
    const reinject = vi.spyOn(chrome.tabs, "sendMessage");
    const waitForRead = holdGmailRead(2, true);

    fireEvent.click(google);
    const release = await waitForRead();
    if (action === "reset") {
      fireEvent.click(screen.getByRole("tab", { name: "CSS" }));
      const reset = await screen.findByRole("button", {
        name: translate("en", "editor.resetHost"),
      });
      await act(async () => {
        fireEvent.click(reset);
      });
    } else {
      await act(async () => {
        fireEvent.click(siteFonts);
      });
    }
    const gmailWhileBlocked = store["mail.google.com"];
    release();
    await waitFor(() => expect(reinject).toHaveBeenCalledTimes(2));

    expect(gmailWhileBlocked).toEqual(override);
    if (action === "reset") {
      expect(store["mail.google.com"]).toBeUndefined();
      fireEvent.click(screen.getByRole("tab", { name: "Fonts" }));
    } else {
      expect(store["mail.google.com"]).toMatchObject({ fontEnabled: true });
    }
    expect(
      screen
        .getByRole("button", { name: "Google" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Gmail" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(siteFonts.getAttribute("aria-checked")).toBe("true");
  },
);

it("keeps site enablement independent of a delayed shared font autosave", async () => {
  store["child.example.com"] = { ...DEFAULT_SETTINGS, fontEnabled: true };
  const originalSet = chrome.storage.local.set;
  let release: (() => void) | undefined;
  vi.spyOn(chrome.storage.local, "set").mockImplementation(async (items) => {
    if (GLOBAL_FONT_STACK_KEY in items)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    await originalSet(items);
  });
  render(<App />);
  await screen.findByText("child.example.com");
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Primary: Inter" }),
  );
  fireEvent.click(screen.getByRole("switch", { name: "Site fonts" }));
  await waitFor(() =>
    expect(
      (store["child.example.com"] as typeof DEFAULT_SETTINGS).fontEnabled,
    ).toBe(false),
  );
  release!();
  await waitFor(() =>
    expect(screen.getByRole("status").textContent).toBe("Saved automatically"),
  );
  expect(
    (store["child.example.com"] as typeof DEFAULT_SETTINGS).fontEnabled,
  ).toBe(false);
});

it("rolls back a rejected site toggle and exposes a visible error", async () => {
  render(<App />);
  await screen.findByText("child.example.com");
  vi.spyOn(chrome.storage.local, "set").mockRejectedValueOnce(
    new Error("storage failed"),
  );
  fireEvent.click(screen.getByRole("switch", { name: "Site fonts" }));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Could not save the change. Try again.",
  );
  expect(
    screen
      .getByRole("switch", { name: "Site fonts" })
      .getAttribute("aria-checked"),
  ).toBe("true");
  expect(store["child.example.com"]).toBeUndefined();
});

async function renderAutoEnableSettings() {
  delete store["example.com"];
  render(<App />);
  await screen.findByText("child.example.com");
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  return {
    autoEnable: screen.getByRole<HTMLButtonElement>("switch", {
      name: "Enable for every website",
    }),
    siteFonts: screen.getByRole<HTMLButtonElement>("switch", {
      name: "Site fonts",
    }),
  };
}

it("syncs the site switch with auto-enable and keeps an explicit override", async () => {
  const { autoEnable, siteFonts } = await renderAutoEnableSettings();
  const write = vi.spyOn(chrome.storage.local, "set");
  expect(siteFonts.getAttribute("aria-checked")).toBe("false");

  fireEvent.click(autoEnable);
  await waitFor(() =>
    expect(siteFonts.getAttribute("aria-checked")).toBe("true"),
  );
  expect(write).toHaveBeenCalledExactlyOnceWith({
    [AUTO_ENABLE_ALL_SITES_KEY]: true,
  });

  fireEvent.click(autoEnable);
  await waitFor(() =>
    expect(siteFonts.getAttribute("aria-checked")).toBe("false"),
  );
  expect(store["child.example.com"]).toBeUndefined();

  fireEvent.click(autoEnable);
  await waitFor(() =>
    expect(siteFonts.getAttribute("aria-checked")).toBe("true"),
  );
  fireEvent.click(siteFonts);
  await waitFor(() =>
    expect(store["child.example.com"]).toMatchObject({ fontEnabled: false }),
  );
  await waitFor(() =>
    expect(siteFonts.getAttribute("aria-checked")).toBe("false"),
  );

  fireEvent.click(autoEnable);
  await waitFor(() =>
    expect(autoEnable.getAttribute("aria-checked")).toBe("false"),
  );
  fireEvent.click(autoEnable);
  await waitFor(() =>
    expect(autoEnable.getAttribute("aria-checked")).toBe("true"),
  );
  expect(siteFonts.getAttribute("aria-checked")).toBe("false");
  expect(store["child.example.com"]).toMatchObject({ fontEnabled: false });

  write.mockRejectedValueOnce(new Error("storage failed"));
  fireEvent.click(autoEnable);
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Could not save the change. Try again.",
  );
  expect(autoEnable.getAttribute("aria-checked")).toBe("true");
  expect(store[AUTO_ENABLE_ALL_SITES_KEY]).toBe(true);
});

it("blocks stale site clicks while auto-enable is being reconciled", async () => {
  const { autoEnable, siteFonts } = await renderAutoEnableSettings();
  const get = chrome.storage.local.get.bind(chrome.storage.local);
  let release: (() => void) | undefined;
  vi.spyOn(chrome.storage.local, "get").mockImplementation(async (keys) => {
    const entries = await get(keys);
    if (Array.isArray(keys) && keys[0] === "child.example.com" && !release) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return entries;
  });

  fireEvent.click(autoEnable);
  await waitFor(() => expect(release).toBeDefined());
  expect(store[AUTO_ENABLE_ALL_SITES_KEY]).toBe(true);
  const wasSiteSwitchDisabled = siteFonts.disabled;
  fireEvent.click(siteFonts);
  await act(async () => release!());

  expect(store["child.example.com"]).toBeUndefined();
  expect(wasSiteSwitchDisabled).toBe(true);
  expect(siteFonts.disabled).toBe(false);
  expect(siteFonts.getAttribute("aria-checked")).toBe("true");
});

it("refreshes the active site even if an unrelated preset read fails", async () => {
  const { autoEnable, siteFonts } = await renderAutoEnableSettings();
  const get = chrome.storage.local.get.bind(chrome.storage.local);
  vi.spyOn(chrome.storage.local, "get").mockImplementation(async (keys) => {
    const entries = await get(keys);
    if (Array.isArray(keys) && keys[0] === "mail.google.com") {
      throw new Error("preset read failed");
    }
    return entries;
  });

  fireEvent.click(autoEnable);
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Could not save the change. Try again.",
  );
  expect(autoEnable.getAttribute("aria-checked")).toBe("true");
  expect(siteFonts.getAttribute("aria-checked")).toBe("true");
});

it("blocks editing when initial storage hydration fails", async () => {
  vi.spyOn(chrome.storage.local, "get").mockRejectedValue(
    new Error("storage failed"),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Could not load settings",
  );
  expect(screen.queryByRole("switch")).toBeNull();
});

it("restores the persisted stack when two rapid autosaves both fail", async () => {
  store[GLOBAL_FONT_STACK_KEY] = ["Inter", "Roboto"];
  render(<App />);
  await screen.findByText("child.example.com");
  vi.spyOn(chrome.storage.local, "set").mockRejectedValue(
    new Error("storage failed"),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Primary: Inter" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Remove Primary: Roboto" }),
  );
  await screen.findByRole("alert");
  expect(
    screen.getByRole("button", { name: "Replace Primary: Inter" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Replace Secondary: Roboto" }),
  ).toBeTruthy();
});

it.each([
  { host: "child.example.com", preset: false },
  { host: "github.com", preset: true },
  { host: "www.github.com", preset: true },
])(
  "preserves legacy font fields when toggling $host (preset=$preset)",
  async ({ host, preset }) => {
    const legacy = {
      ...DEFAULT_SETTINGS,
      fontFamily: "Lato",
      monoFontFamily: "Roboto",
      fontEnabled: true,
    };
    store[host] = { ...legacy };
    store["github.com"] = { ...legacy };
    vi.stubGlobal("chrome", {
      ...createChromeStub(store),
      tabs: {
        query: async () => [{ id: 1, url: `https://${host}/` }],
        sendMessage: async () => {},
      },
    });
    render(<App />);
    await screen.findByText(host);
    fireEvent.click(
      preset
        ? screen.getByRole("button", { name: "GitHub" })
        : screen.getByRole("switch", { name: "Site fonts" }),
    );
    await waitFor(() =>
      expect((store[host] as typeof DEFAULT_SETTINGS).fontEnabled).toBe(false),
    );
    expect(store[host]).toEqual({ ...legacy, fontEnabled: false });
    if (preset)
      expect(store["github.com"]).toEqual({ ...legacy, fontEnabled: false });
    expect(store[GLOBAL_FONT_STACK_KEY]).toEqual(["Inter"]);
  },
);

function reorderInter() {
  const handle = screen.getByRole("button", { name: "Reorder Inter" });
  fireEvent.keyDown(handle, { key: " " });
  fireEvent.keyDown(handle, { key: "End" });
  fireEvent.keyDown(handle, { key: "Enter" });
}

it.each(["keyboard", "drag"])(
  "persists a %s reordered shared stack, updates roles/preview, and hydrates that order after reopening",
  async (input) => {
    store[GLOBAL_FONT_STACK_KEY] = ["Inter", "Vazirmatn", "Exact Local Family"];
    const initialSite = structuredClone(store["example.com"]);
    const { unmount } = render(<App />);
    await screen.findByText("child.example.com");
    if (input === "keyboard") reorderInter();
    else {
      const dataTransfer = { setData: vi.fn() };
      fireEvent.dragStart(
        screen.getByRole("button", { name: "Reorder Inter" }),
        { dataTransfer },
      );
      fireEvent.drop(
        screen
          .getByRole("button", { name: "Reorder Exact Local Family" })
          .closest("[data-font-row]")!,
        { dataTransfer },
      );
    }
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Saved automatically",
      ),
    );
    expect(store[GLOBAL_FONT_STACK_KEY]).toEqual([
      "Vazirmatn",
      "Exact Local Family",
      "Inter",
    ]);
    expect(store["example.com"]).toEqual(initialSite);
    expect(store["child.example.com"]).toBeUndefined();
    expect(
      screen.getByRole("button", { name: "Replace Primary: Vazirmatn" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", {
        name: "Replace Secondary: Exact Local Family",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Replace Fallback 3: Inter" }),
    ).toBeTruthy();
    expect(
      screen.getByDisplayValue("The web, your way.").style.fontFamily,
    ).toBe('Vazirmatn, "Exact Local Family", Inter');
    unmount();
    render(<App />);
    await screen.findByRole("button", { name: "Replace Primary: Vazirmatn" });
    fireEvent.click(
      screen.getByRole("button", {
        name: "Remove Secondary: Exact Local Family",
      }),
    );
    await waitFor(() =>
      expect(store[GLOBAL_FONT_STACK_KEY]).toEqual(["Vazirmatn", "Inter"]),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Replace Secondary: Inter" }),
    );
    expect(
      await screen.findByPlaceholderText("Search or type a font name"),
    ).toBeTruthy();
  },
);

it("rolls back the exact saved stack and preview on a rejected reorder, then permits retry", async () => {
  store[GLOBAL_FONT_STACK_KEY] = ["Inter", "Vazirmatn"];
  render(<App />);
  await screen.findByText("child.example.com");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(chrome.storage.local, "set").mockRejectedValueOnce(
    new Error("storage failed"),
  );
  reorderInter();
  expect((await screen.findByRole("alert")).textContent).toBe(
    translate("en", "popup.saveError"),
  );
  expect(store[GLOBAL_FONT_STACK_KEY]).toEqual(["Inter", "Vazirmatn"]);
  expect(
    screen.getByRole("button", { name: "Replace Primary: Inter" }),
  ).toBeTruthy();
  expect(screen.getByDisplayValue("The web, your way.").style.fontFamily).toBe(
    "Inter, Vazirmatn",
  );
  reorderInter();
  await waitFor(() =>
    expect(store[GLOBAL_FONT_STACK_KEY]).toEqual(["Vazirmatn", "Inter"]),
  );
});
