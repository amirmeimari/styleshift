// Global and per-host settings persisted in chrome.storage.local.

import {
  BUILTIN_MONO_FONT_NAMES,
  BUILTIN_SANS_FONT_NAMES,
  DEFAULT_MONO_FONT,
} from "./builtin-fonts";
import { distinctFontNames } from "./font-stack";
import {
  AUTO_ENABLE_ALL_SITES_KEY,
  DEFAULT_SETTINGS,
  GLOBAL_CSS_KEY,
  GLOBAL_ENABLED_KEY,
  GLOBAL_FONT_STACK_KEY,
  GLOBAL_MONO_FONT_STACK_KEY,
  SAVED_TEXT_FONT_NAMES_KEY,
  SAVED_CODE_FONT_NAMES_KEY,
  TYPOGRAPHY_KEY,
  hostSettingsCandidates,
  hostSettingsKeyVariants,
  isPreActivatedHost,
  normalizeRuleHostname,
  normalizeTypography,
  type StoredHostSettings,
  type StyleShiftSettings,
  type StyleShiftStorage,
  type TypographySettings,
} from "./style-core";

export const PREVIEW_TEXT_KEY = "__styleshift_preview_text__";
export const DEFAULT_PREVIEW_TEXT = "The web, your way.";

export async function readPreviewText(): Promise<string> {
  const stored = await chrome.storage.local.get(PREVIEW_TEXT_KEY);
  const text: unknown = stored[PREVIEW_TEXT_KEY];
  return typeof text === "string" ? text : DEFAULT_PREVIEW_TEXT;
}

export async function updatePreviewText(text: string): Promise<void> {
  await chrome.storage.local.set({ [PREVIEW_TEXT_KEY]: text });
}

export async function readGlobalEnabled(): Promise<boolean> {
  const stored = (await chrome.storage.local.get(GLOBAL_ENABLED_KEY)) as Record<
    string,
    boolean | undefined
  >;
  return stored[GLOBAL_ENABLED_KEY] ?? true;
}

export async function updateGlobalEnabled(enabled: boolean): Promise<void> {
  await chrome.storage.local.set({ [GLOBAL_ENABLED_KEY]: enabled });
}

// Shared readers define selection for both UI and page injection. Missing
// keys use the defaults below; explicit [] disables that override. Legacy
// host font fields are retained as data, never promoted into shared stacks.
export type StoredFontStack = { value: string[]; exists: boolean };

export async function readGlobalFontStackEntry(): Promise<StoredFontStack> {
  const stored = (await chrome.storage.local.get(
    GLOBAL_FONT_STACK_KEY,
  )) as Record<string, string[] | undefined>;
  return {
    value: stored[GLOBAL_FONT_STACK_KEY] ?? [],
    exists: Object.prototype.hasOwnProperty.call(stored, GLOBAL_FONT_STACK_KEY),
  };
}

export async function readGlobalFontStack(): Promise<string[]> {
  return (await readGlobalFontStackEntry()).value;
}

export async function readSavedFontNames(): Promise<{
  text: string[];
  code: string[];
}> {
  // The old shared list did not record which picker added a name.
  const stored = (await chrome.storage.local.get([
    SAVED_TEXT_FONT_NAMES_KEY,
    SAVED_CODE_FONT_NAMES_KEY,
  ])) as Record<string, string[] | undefined>;
  return {
    text: stored[SAVED_TEXT_FONT_NAMES_KEY] ?? [],
    code: stored[SAVED_CODE_FONT_NAMES_KEY] ?? [],
  };
}

let fontStackWriteQueue = Promise.resolve<string[]>([]);

function saveFontSelection(
  key: typeof GLOBAL_FONT_STACK_KEY | typeof GLOBAL_MONO_FONT_STACK_KEY,
  savedKey: typeof SAVED_TEXT_FONT_NAMES_KEY | typeof SAVED_CODE_FONT_NAMES_KEY,
  next: string[],
  listedFonts: readonly string[],
): Promise<string[]> {
  fontStackWriteQueue = fontStackWriteQueue
    .catch(() => undefined)
    .then(async () => {
      const stored = (await chrome.storage.local.get([
        key,
        savedKey,
      ])) as Record<string, string[] | undefined>;
      const saved = stored[savedKey] ?? [];
      // Preserve the previous selection even when it predates this history.
      const localNames = distinctFontNames(
        [...(stored[key] ?? []), ...next],
        listedFonts,
      );
      const nextSaved = distinctFontNames([...saved, ...localNames]);
      await chrome.storage.local.set({
        [key]: next,
        ...(nextSaved.length ? { [savedKey]: nextSaved } : {}),
      });
      return nextSaved;
    });
  return fontStackWriteQueue;
}

export async function updateGlobalFontStack(
  fontStack: string[],
  uploadedFontNames: string[] = [],
): Promise<string[]> {
  return saveFontSelection(
    GLOBAL_FONT_STACK_KEY,
    SAVED_TEXT_FONT_NAMES_KEY,
    fontStack,
    [...BUILTIN_SANS_FONT_NAMES, ...uploadedFontNames],
  );
}

export async function readGlobalMonoFontStackEntry(): Promise<StoredFontStack> {
  const stored = (await chrome.storage.local.get(
    GLOBAL_MONO_FONT_STACK_KEY,
  )) as Record<string, string[] | undefined>;
  return {
    value: stored[GLOBAL_MONO_FONT_STACK_KEY] ?? [DEFAULT_MONO_FONT],
    exists: Object.prototype.hasOwnProperty.call(
      stored,
      GLOBAL_MONO_FONT_STACK_KEY,
    ),
  };
}

export async function readGlobalMonoFontStack(): Promise<string[]> {
  return (await readGlobalMonoFontStackEntry()).value;
}

export async function updateGlobalMonoFontStack(
  fontStack: string[],
  uploadedFontNames: string[] = [],
): Promise<string[]> {
  return saveFontSelection(
    GLOBAL_MONO_FONT_STACK_KEY,
    SAVED_CODE_FONT_NAMES_KEY,
    fontStack,
    [...BUILTIN_MONO_FONT_NAMES, ...uploadedFontNames],
  );
}

export async function readGlobalCSS(): Promise<string> {
  const stored = (await chrome.storage.local.get(GLOBAL_CSS_KEY)) as Record<
    string,
    string | undefined
  >;
  return stored[GLOBAL_CSS_KEY] ?? "";
}

export async function updateGlobalCSS(css: string): Promise<void> {
  await chrome.storage.local.set({ [GLOBAL_CSS_KEY]: css });
}

export async function readAutoEnableAllSites(): Promise<boolean> {
  const stored = (await chrome.storage.local.get(
    AUTO_ENABLE_ALL_SITES_KEY,
  )) as Record<string, boolean | undefined>;
  return stored[AUTO_ENABLE_ALL_SITES_KEY] ?? false;
}

export async function updateAutoEnableAllSites(
  enabled: boolean,
): Promise<void> {
  await chrome.storage.local.set({ [AUTO_ENABLE_ALL_SITES_KEY]: enabled });
}

export type ResolvedHostSettings = {
  settings: StyleShiftSettings;
  /** The nearest eligible record, which supplies the site's font state. */
  sourceHost: string | null;
  /** The eligible record supplying CSS, which can be farther up the chain. */
  cssSourceHost: string | null;
  /** True when sourceHost is an ancestor of the requested hostname. */
  inherited: boolean;
};

function getStoredHostSettings(stored: StyleShiftStorage, host: string) {
  for (const key of hostSettingsKeyVariants(host)) {
    if (Object.hasOwn(stored, key) && stored[key]) return stored[key];
  }
  return undefined;
}

// A full record supplies both font and CSS settings. A font-only record
// keeps looking for CSS, with any opted-out ancestor still stopping the walk.
export function resolveStoredHostSettings(
  hostname: string,
  stored: StyleShiftStorage,
  autoEnable: boolean,
): ResolvedHostSettings {
  const candidates = hostSettingsCandidates(hostname);
  const fallbackFontEnabled =
    autoEnable || isPreActivatedHost(candidates[0] ?? "");
  let sourceHost: string | null = null;
  let cssSourceHost: string | null = null;
  let site: StoredHostSettings | undefined;
  let css: StoredHostSettings | undefined;

  for (const host of candidates) {
    const record = getStoredHostSettings(stored, host);
    if (!record) continue;
    if (host !== candidates[0] && record.includeSubdomains === false) break;
    sourceHost ??= host;
    site ??= record;
    if (record.inheritCSS !== true) {
      cssSourceHost = host;
      css = record;
      break;
    }
  }

  return {
    settings: {
      fontFamily: site?.fontFamily ?? DEFAULT_SETTINGS.fontFamily,
      monoFontFamily: site?.monoFontFamily ?? DEFAULT_SETTINGS.monoFontFamily,
      fontEnabled: site?.fontEnabled ?? fallbackFontEnabled,
      cssEnabled: css?.cssEnabled ?? DEFAULT_SETTINGS.cssEnabled,
      customCSS: css?.customCSS ?? DEFAULT_SETTINGS.customCSS,
      includeSubdomains:
        site?.includeSubdomains ?? DEFAULT_SETTINGS.includeSubdomains,
    },
    sourceHost,
    cssSourceHost,
    inherited: sourceHost !== null && sourceHost !== candidates[0],
  };
}

async function readHostSettingsInputs(hostname: string) {
  return Promise.all([
    chrome.storage.local.get(
      hostSettingsCandidates(hostname).flatMap(hostSettingsKeyVariants),
    ) as Promise<StyleShiftStorage>,
    readAutoEnableAllSites(),
  ]);
}

export async function resolveHostSettings(
  hostname: string,
): Promise<ResolvedHostSettings> {
  const [stored, autoEnable] = await readHostSettingsInputs(hostname);
  return resolveStoredHostSettings(hostname, stored, autoEnable);
}

export async function readHostSettings(
  hostname: string,
): Promise<StyleShiftSettings> {
  return (await resolveHostSettings(hostname)).settings;
}

export async function updateHostSettings(
  hostname: string,
  settings: StoredHostSettings,
): Promise<void> {
  await chrome.storage.local.set({
    [normalizeRuleHostname(hostname)]: settings,
  });
}

type HostSettingsPatch = Partial<StyleShiftSettings>;

export async function patchHostSettings(
  hostname: string,
  change:
    HostSettingsPatch | ((current: StyleShiftSettings) => HostSettingsPatch),
): Promise<ResolvedHostSettings> {
  const host = normalizeRuleHostname(hostname);
  const [stored, autoEnable] = await readHostSettingsInputs(hostname);
  const { settings } = resolveStoredHostSettings(hostname, stored, autoEnable);
  const patch = typeof change === "function" ? change(settings) : change;
  const own = getStoredHostSettings(stored, host);
  const next: StoredHostSettings = {
    ...DEFAULT_SETTINGS,
    ...(own ?? { inheritCSS: true }),
    ...patch,
    fontEnabled: patch.fontEnabled ?? settings.fontEnabled,
  };

  // Only a CSS edit may replace inherited CSS with a local stylesheet.
  if (patch.cssEnabled !== undefined || patch.customCSS !== undefined) {
    next.cssEnabled = patch.cssEnabled ?? settings.cssEnabled;
    next.customCSS = patch.customCSS ?? settings.customCSS;
    delete next.inheritCSS;
  }

  await updateHostSettings(hostname, next);
  return resolveStoredHostSettings(
    hostname,
    { ...stored, [host]: next },
    autoEnable,
  );
}

// Un-customize: drop this host's own record so it inherits again.
export async function clearHostSettings(hostname: string): Promise<void> {
  await chrome.storage.local.remove(
    hostSettingsKeyVariants(normalizeRuleHostname(hostname)),
  );
}

export async function readTypography(): Promise<TypographySettings> {
  const stored = (await chrome.storage.local.get(TYPOGRAPHY_KEY)) as Record<
    string,
    unknown
  >;
  return normalizeTypography(stored[TYPOGRAPHY_KEY]);
}

// Serialize this page's slider writes and read storage inside each queued
// operation. A cached result would restore stale fields after a backup import
// or a change from another extension page.
let typographyWriteQueue: Promise<TypographySettings> | null = null;

export async function updateTypography(
  patch: Partial<TypographySettings>,
): Promise<TypographySettings> {
  typographyWriteQueue = (typographyWriteQueue ?? Promise.resolve())
    .catch(() => undefined)
    .then(async () => {
      const current = await readTypography();
      const next = normalizeTypography({ ...current, ...patch });
      await chrome.storage.local.set({ [TYPOGRAPHY_KEY]: next });
      return next;
    });
  return typographyWriteQueue;
}
