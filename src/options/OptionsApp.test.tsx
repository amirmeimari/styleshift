import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { OptionsApp } from "./OptionsApp";
import { createChromeStub } from "@/shared/test-chrome";
import { storeCssDraftHandoff } from "@/shared/css-draft-handoff";
import {
  DEFAULT_SETTINGS,
  GLOBAL_CSS_KEY,
  GLOBAL_ENABLED_KEY,
  TYPOGRAPHY_KEY,
} from "@/shared/style-core";
import { translate } from "@/shared/i18n/translations";

vi.mock("@/shared/i18n/use-i18n", () => ({
  useI18n: () => ({
    t: (key: string, vars?: Record<string, string | number>) =>
      translate("en", key, vars),
    dir: "ltr",
    locale: "en",
    setLocale: vi.fn(),
  }),
}));
vi.mock("@/shared/theme-provider", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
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
beforeEach(() => {
  store = {
    "example.com": {
      ...DEFAULT_SETTINGS,
      fontEnabled: true,
      cssEnabled: true,
      customCSS: "body { color: red; }",
    },
  };
  vi.stubGlobal("chrome", createChromeStub(store));
  window.history.replaceState({}, "", "/options.html?host=example.com");
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("options editor state boundaries", () => {
  it("does not attach a transferred site draft to a different hostname", async () => {
    const hash = await storeCssDraftHandoff({
      site: { host: "original.example", css: "draft CSS" },
      global: "global draft CSS",
    });
    window.history.replaceState(
      {},
      "",
      "/options.html?host=example.com" + hash,
    );
    render(<OptionsApp />);

    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not load the CSS drafts from the popup.",
    );
    expect(
      (
        await screen.findByRole<HTMLTextAreaElement>("textbox", {
          name: "This site: example.com",
        })
      ).value,
    ).toBe("body { color: red; }");
    expect(window.location.hash).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Global CSS" }));
    expect(
      (
        await screen.findByRole<HTMLTextAreaElement>("textbox", {
          name: "Global CSS",
        })
      ).value,
    ).toBe("global draft CSS");
  });

  it("canonicalizes the requested host for a trusted site draft", async () => {
    const hash = await storeCssDraftHandoff({
      site: { host: "_child.example.com", css: "draft CSS" },
    });
    window.history.replaceState(
      {},
      "",
      "/options.html?host=_CHILD.EXAMPLE.COM." + hash,
    );
    render(<OptionsApp />);
    expect(
      (
        await screen.findByRole<HTMLTextAreaElement>("textbox", {
          name: "This site: _child.example.com",
        })
      ).value,
    ).toBe("draft CSS");
  });

  it("keeps the direct-link hostname validation without a trusted draft", async () => {
    window.history.replaceState(
      {},
      "",
      "/options.html?host=_child.example.com",
    );
    render(<OptionsApp />);
    await screen.findByRole("button", { name: "Sites" });
    expect(screen.queryByRole("textbox", { name: /^This site:/ })).toBeNull();
  });

  it("excludes reserved storage keys from site draft handoffs", async () => {
    const hash = await storeCssDraftHandoff({
      site: { host: "__styleshift.example", css: "site draft CSS" },
      global: "global draft CSS",
    });
    window.history.replaceState({}, "", "/options.html?css=global" + hash);
    render(<OptionsApp />);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(
      (
        await screen.findByRole<HTMLTextAreaElement>("textbox", {
          name: "Global CSS",
        })
      ).value,
    ).toBe("global draft CSS");
    fireEvent.click(screen.getByRole("button", { name: "Sites" }));
    expect(screen.queryByRole("textbox", { name: /^This site:/ })).toBeNull();
  });

  async function openRestorePreview() {
    window.history.replaceState({}, "", "/options.html?view=settings");
    render(<OptionsApp />);
    await screen.findByRole("button", { name: "Choose file…" });
    const input = document.querySelector(
      'input[type="file"][accept=".json,application/json"]',
    )!;
    const file = {
      text: async () =>
        JSON.stringify({
          format: "styleshift-backup",
          version: 1,
          globals: {
            enabled: false,
            autoEnableAllSites: "invalid",
            theme: "invalid",
          },
          sites: {
            "new.example": { ...DEFAULT_SETTINGS, customCSS: "imported CSS" },
            "https://skipped.example/path": DEFAULT_SETTINGS,
          },
          fonts: [
            {
              id: "skipped",
              name: "Skipped Named Font",
              format: "invalid",
              data: "AAAA",
            },
          ],
        }),
    };
    fireEvent.change(input, { target: { files: [file] } });
    return screen.findByRole<HTMLButtonElement>("button", { name: "Import" });
  }

  it("previews sheets and settings, and identifies existing data Replace will remove", async () => {
    store[GLOBAL_CSS_KEY] = "stored global CSS";
    await openRestorePreview();
    expect(screen.getByText("Will apply")).toBeTruthy();
    expect(screen.getByText("Stylesheets (1)")).toBeTruthy();
    expect(screen.getByText("Settings (1)")).toBeTruthy();
    expect(
      screen.getByText(
        `${translate("en", "options.newSites")} has an invalid value.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Will remove")).toBeNull();
    expect(
      screen.getByText(/skipped\.example\/path.*hostname is invalid/),
    ).toBeTruthy();
    expect(
      screen.getByText(/Skipped Named Font.*unsupported format/),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("radio", { name: "Replace everything" }));
    const removalPreview = within(
      screen.getByText("Will remove").parentElement!,
    );
    expect(removalPreview.getByText("Stylesheets (2)")).toBeTruthy();
    expect(removalPreview.getByText("Global CSS")).toBeTruthy();
    expect(store[GLOBAL_CSS_KEY]).toBe("stored global CSS");

    const confirmImport = screen.getByRole("button", { name: "Import" });
    confirmImport.focus();
    fireEvent.click(confirmImport);
    const receipt = await screen.findByRole("heading", {
      name: "Import complete.",
    });
    await waitFor(() => expect(document.activeElement).toBe(receipt));
    expect(
      within(screen.getByText("Removed").parentElement!).getByText(
        "Stylesheets (2)",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Skipped")).toBeTruthy();
    expect(
      screen.getByText(/Skipped Named Font.*unsupported format/),
    ).toBeTruthy();
    expect(store[GLOBAL_CSS_KEY]).toBeUndefined();
  });

  it("only reports real stylesheets when Replace removes a persisted empty global CSS key", async () => {
    store[GLOBAL_CSS_KEY] = "";
    await openRestorePreview();
    fireEvent.click(screen.getByRole("radio", { name: "Replace everything" }));
    const removal = within(screen.getByText("Will remove").parentElement!);
    expect(removal.getByText("Stylesheets (1)")).toBeTruthy();
    expect(removal.queryByText("Global CSS")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Import complete.");
    expect(store[GLOBAL_CSS_KEY]).toBeUndefined();
  });

  it.each([0, 1])(
    "requires a separate activation (click detail %i) when Replace would remove newly saved data",
    async (detail) => {
      await openRestorePreview();
      fireEvent.click(
        screen.getByRole("radio", { name: "Replace everything" }),
      );
      store["saved-after-preview.example"] = DEFAULT_SETTINGS;

      fireEvent.click(screen.getByRole("button", { name: "Import" }), {
        detail: 1,
      });
      expect((await screen.findByRole("alert")).textContent).toMatch(
        /Review the updated preview/,
      );
      expect(screen.getByText("saved-after-preview.example")).toBeTruthy();
      expect(store["saved-after-preview.example"]).toBeDefined();

      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Import" }), {
          detail: 2,
        });
      });
      expect(store["saved-after-preview.example"]).toBeDefined();

      fireEvent.click(screen.getByRole("button", { name: "Import" }), {
        detail,
      });
      await screen.findByText("Import complete.");
      expect(store["saved-after-preview.example"]).toBeUndefined();
    },
  );

  it("moves focus to the error when restore fails", async () => {
    const confirmImport = await openRestorePreview();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(chrome.storage.local, "set").mockRejectedValueOnce(
      new Error("storage failed"),
    );
    confirmImport.focus();
    fireEvent.click(confirmImport);
    const error = await screen.findByRole("alert");
    expect(error.textContent).toMatch(/Import failed/);
    await waitFor(() => expect(document.activeElement).toBe(error));
  });

  it("disables confirmation while a restore write is in progress", async () => {
    const confirmImport = await openRestorePreview();
    const originalSet = chrome.storage.local.set;
    let release!: () => void;
    const pendingWrite = new Promise<void>((resolve) => {
      release = resolve;
    });
    const set = vi
      .spyOn(chrome.storage.local, "set")
      .mockImplementation(async (items) => {
        await pendingWrite;
        await originalSet(items);
      });
    try {
      fireEvent.click(confirmImport);
      expect(confirmImport.disabled).toBe(true);
      fireEvent.click(confirmImport);
      await waitFor(() => expect(set).toHaveBeenCalledTimes(1));
    } finally {
      await act(async () => {
        release();
      });
    }
    expect(set).toHaveBeenCalledTimes(1);
  });
  it("lists and opens a saved IPv6 rule from the popup's editor link", async () => {
    store["[::1]"] = {
      ...DEFAULT_SETTINGS,
      customCSS: "body { color: blue; }",
    };
    window.history.replaceState({}, "", "/options.html?host=%5B%3A%3A1%5D");
    render(<OptionsApp />);

    await screen.findByRole("switch", { name: "Fonts: [::1]" });
    const editor = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "This site: [::1]",
    });
    expect(editor.value).toBe("body { color: blue; }");
  });

  it("adds an IPv6 site by URL and opens its editor from the site list", async () => {
    window.history.replaceState({}, "", "/options.html?view=sites");
    render(<OptionsApp />);

    fireEvent.change(
      await screen.findByRole("textbox", { name: "example.com" }),
      {
        target: { value: "http://[2001:0db8::1]:8080/" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Add site" }));
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit [2001:db8::1]" }),
    );
    await screen.findByRole("textbox", { name: "This site: [2001:db8::1]" });
    expect(store["[2001:db8::1]"]).toMatchObject({ fontEnabled: true });
  });

  it("shows dotted aliases as one site and removes both keys on bulk reset", async () => {
    store["example.com."] = {
      ...DEFAULT_SETTINGS,
      customCSS: "legacy dotted CSS",
    };
    window.history.replaceState({}, "", "/options.html?host=example.com.");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<OptionsApp />);

    const editor = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "This site: example.com",
    });
    expect(editor.value).toBe("body { color: red; }");
    expect(
      screen.getAllByRole("switch", { name: "Fonts: example.com" }),
    ).toHaveLength(1);
    expect(
      screen.queryByRole("switch", { name: "Fonts: example.com." }),
    ).toBeNull();
    fireEvent.click(
      screen.getByRole("button", {
        name: translate("en", "options.clearAllSites"),
      }),
    );
    await waitFor(() => expect(store["example.com."]).toBeUndefined());
    expect(store["example.com"]).toBeUndefined();
  });

  it("does not apply a completed save response to a different site's editor", async () => {
    store["other.example"] = { ...DEFAULT_SETTINGS, customCSS: "other CSS" };
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<OptionsApp />);
    const editor = await screen.findByRole("textbox", {
      name: "This site: example.com",
    });
    const originalSet = chrome.storage.local.set;
    let release: (() => void) | undefined;
    vi.spyOn(chrome.storage.local, "set").mockImplementation(async (items) => {
      if ("example.com" in items)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      await originalSet(items);
    });
    fireEvent.change(editor, { target: { value: "saved first site CSS" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(release).toBeTypeOf("function"));
    fireEvent.click(screen.getByRole("button", { name: "Edit other.example" }));
    await screen.findByRole("textbox", { name: "This site: other.example" });
    release!();
    await waitFor(() =>
      expect((store["example.com"] as typeof DEFAULT_SETTINGS).customCSS).toBe(
        "saved first site CSS",
      ),
    );
    expect(
      screen.getByRole("button", { name: "Reset" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  it("reports a rejected master switch write and keeps the stored state", async () => {
    window.history.replaceState({}, "", "/options.html?view=settings");
    render(<OptionsApp />);
    const toggle = await screen.findByRole("switch", {
      name: "Enable StyleShift",
    });
    vi.spyOn(chrome.storage.local, "set").mockRejectedValueOnce(
      new Error("storage failed"),
    );
    fireEvent.click(toggle);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Could not save the change. Try again.",
    );
    expect(toggle.getAttribute("aria-checked")).toBe("true");
  });

  it("explains that the browser minimum stays active when StyleShift is switched off", async () => {
    window.history.replaceState({}, "", "/options.html?view=settings");
    store[TYPOGRAPHY_KEY] = { minFontSize: 20 };
    render(<OptionsApp />);

    fireEvent.click(
      await screen.findByRole("switch", { name: "Enable StyleShift" }),
    );
    await waitFor(() => expect(store[GLOBAL_ENABLED_KEY]).toBe(false));

    const minimum = screen.getByRole<HTMLInputElement>("slider", {
      name: "Minimum font size",
      description:
        /on all sites, even when the StyleShift master switch is off/,
    });
    expect(minimum.value).toBe("20");
    expect(minimum.disabled).toBe(false);
  });

  it("saves only CSS after a site switch changes while the editor is open", async () => {
    render(<OptionsApp />);
    const editor = await screen.findByRole("textbox", {
      name: "This site: example.com",
    });
    const toggle = await screen.findByRole("switch", {
      name: "Fonts: example.com",
    });
    fireEvent.click(toggle);
    await waitFor(() =>
      expect(
        (store["example.com"] as typeof DEFAULT_SETTINGS).fontEnabled,
      ).toBe(false),
    );
    fireEvent.change(editor, { target: { value: "body { color: blue; }" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect((store["example.com"] as typeof DEFAULT_SETTINGS).customCSS).toBe(
        "body { color: blue; }",
      ),
    );
    expect((store["example.com"] as typeof DEFAULT_SETTINGS).fontEnabled).toBe(
      false,
    );
  });

  it("removes CSS without restoring an older subdomain setting", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    render(<OptionsApp />);
    await screen.findByRole("textbox", { name: "This site: example.com" });
    fireEvent.click(
      await screen.findByRole("checkbox", { name: "Subdomains" }),
    );
    await waitFor(() =>
      expect(
        (store["example.com"] as typeof DEFAULT_SETTINGS).includeSubdomains,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove CSS" }));
    await waitFor(() =>
      expect((store["example.com"] as typeof DEFAULT_SETTINGS).customCSS).toBe(
        "",
      ),
    );
    expect(
      (store["example.com"] as typeof DEFAULT_SETTINGS).includeSubdomains,
    ).toBe(false);
  });

  it("confirms draft loss, shows import success in Settings, and refreshes the site editor", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    window.history.replaceState({}, "", "/options.html?view=sites");
    render(<OptionsApp />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Edit example.com" }),
    );
    const editor = await screen.findByRole("textbox", {
      name: "This site: example.com",
    });
    fireEvent.change(editor, { target: { value: "unsaved CSS" } });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const file = {
      text: async () =>
        JSON.stringify({
          format: "styleshift-backup",
          version: 1,
          exportedAt: "2026-11-01T00:00:00.000Z",
          globals: {},
          sites: {
            "example.com": { ...DEFAULT_SETTINGS, customCSS: "imported CSS" },
          },
        }),
    };
    const input = document.querySelector(
      'input[type="file"][accept=".json,application/json"]',
    )!;
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(await screen.findByRole("button", { name: "Import" }));
    expect(confirm).toHaveBeenCalled();
    expect((store["example.com"] as typeof DEFAULT_SETTINGS).customCSS).toBe(
      "body { color: red; }",
    );
    confirm.mockReturnValue(true);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Import" }));
    });
    expect((store["example.com"] as typeof DEFAULT_SETTINGS).customCSS).toBe(
      "imported CSS",
    );
    expect(window.location.search).toBe("?view=settings");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Settings",
    );
    expect(screen.getByRole("status").textContent).toBe("Import complete.");
    expect(screen.getByText("Sites (1)")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sites" }));
    expect(
      (
        (await screen.findByRole("textbox", {
          name: "This site: example.com",
        })) as HTMLTextAreaElement
      ).value,
    ).toBe("imported CSS");
    expect(store[TYPOGRAPHY_KEY]).toBeUndefined();
  });
});
