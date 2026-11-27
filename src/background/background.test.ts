import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/shared/style-core";
import { readHostSettings, updateHostSettings } from "@/shared/storage";
import { createChromeStub } from "@/shared/test-chrome";

afterEach(() => vi.unstubAllGlobals());

it("toggles only fonts through the shortcut when the active host inherits CSS", async () => {
  const parent = {
    ...DEFAULT_SETTINGS,
    fontEnabled: true,
    customCSS: "body { color: red; }",
  };
  const stub = createChromeStub({ "example.com": parent });
  const addCommandListener =
    vi.fn<(callback: (command: string) => void) => void>();
  const sendMessage = vi.fn(async () => {});
  vi.stubGlobal("chrome", {
    ...stub,
    runtime: { ...stub.runtime, onInstalled: { addListener: vi.fn() } },
    tabs: {
      onUpdated: { addListener: vi.fn() },
      query: async () => [{ id: 1, url: "https://child.example.com/" }],
      sendMessage,
    },
    commands: { onCommand: { addListener: addCommandListener } },
  });

  await import("./background");
  const [toggle] = addCommandListener.mock.calls[0];
  toggle("toggle-font");
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());

  expect(await readHostSettings("child.example.com")).toMatchObject({
    fontEnabled: false,
    customCSS: parent.customCSS,
  });
  await updateHostSettings("example.com", { ...parent, customCSS: "" });
  expect(await readHostSettings("child.example.com")).toMatchObject({
    fontEnabled: false,
    customCSS: "",
  });
});
