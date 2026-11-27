// The only file that touches chrome.storage for export/import. All shape
// validation lives in backup.ts (pure); this module just collects the
// current state into that shape, and writes a validated backup back out.

import {
  buildBackup,
  isHostSettingsKey,
  isValidHostSettingsKey,
  type StyleShiftBackup,
  type StyleShiftBackupGlobals,
} from "./backup";
import {
  AUTO_ENABLE_ALL_SITES_KEY,
  CUSTOM_FONTS_KEY,
  CUSTOM_FONT_INDEX_KEY,
  GLOBAL_CSS_KEY,
  GLOBAL_ENABLED_KEY,
  GLOBAL_FONT_STACK_KEY,
  GLOBAL_MONO_FONT_STACK_KEY,
  SAVED_TEXT_FONT_NAMES_KEY,
  SAVED_CODE_FONT_NAMES_KEY,
  TYPOGRAPHY_KEY,
  normalizeTypography,
  type StoredHostSettings,
} from "./style-core";
import { readCustomFonts, updateCustomFont } from "./custom-fonts";
import {
  readAutoEnableAllSites,
  readGlobalCSS,
  readGlobalEnabled,
  readGlobalFontStack,
  readGlobalMonoFontStack,
  readTypography,
  PREVIEW_TEXT_KEY,
} from "./storage";
import { LOCALE_STORAGE_KEY, isLocaleCode } from "./i18n/locales";
import { THEME_STORAGE_KEY, isThemePref } from "./theme";

export async function collectBackup(
  includeFonts: boolean,
): Promise<StyleShiftBackup> {
  const [
    all,
    enabled,
    autoEnableAllSites,
    fontStack,
    monoFontStack,
    typography,
    globalCSS,
    customFonts,
  ] = await Promise.all([
    chrome.storage.local.get(null) as Promise<Record<string, unknown>>,
    readGlobalEnabled(),
    readAutoEnableAllSites(),
    readGlobalFontStack(),
    readGlobalMonoFontStack(),
    readTypography(),
    readGlobalCSS(),
    includeFonts ? readCustomFonts() : Promise.resolve({}),
  ]);

  const sites: Record<string, StoredHostSettings> = {};
  for (const [key, value] of Object.entries(all)) {
    if (isHostSettingsKey(key) && value && typeof value === "object") {
      sites[key] = value as StoredHostSettings;
    }
  }

  const globals: StyleShiftBackupGlobals = {
    enabled,
    autoEnableAllSites,
    fontStack,
    monoFontStack,
    typography,
  };
  const savedTextFontNames = all[SAVED_TEXT_FONT_NAMES_KEY];
  const savedCodeFontNames = all[SAVED_CODE_FONT_NAMES_KEY];
  if (Array.isArray(savedTextFontNames))
    globals.savedTextFontNames = savedTextFontNames;
  if (Array.isArray(savedCodeFontNames))
    globals.savedCodeFontNames = savedCodeFontNames;

  // Unlike fontStack/typography (recoverable preferences safe to always
  // round-trip), global CSS is user-authored content - only include it when
  // non-empty, so a merge-mode import from a profile that never set any
  // doesn't silently wipe the importing profile's global CSS. GLOBAL_KEY_MAP
  // writes any field present here, in every mode.
  if (globalCSS) {
    globals.globalCSS = globalCSS;
  }

  if (isLocaleCode(all[LOCALE_STORAGE_KEY])) {
    globals.locale = all[LOCALE_STORAGE_KEY];
  }
  if (isThemePref(all[THEME_STORAGE_KEY])) {
    globals.theme = all[THEME_STORAGE_KEY];
  }

  let appVersion: string | undefined;
  try {
    appVersion = chrome.runtime.getManifest().version;
  } catch {
    appVersion = undefined;
  }

  return buildBackup({
    globals,
    sites,
    fonts: includeFonts ? Object.values(customFonts) : undefined,
    appVersion,
  });
}

type GlobalField = keyof StyleShiftBackupGlobals;
type RestoreSetting = Exclude<GlobalField, "globalCSS"> | "previewText";

export type BackupChanges = {
  sites: string[];
  stylesheets: (string | null)[];
  settings: RestoreSetting[];
  fonts: string[];
};

export type BackupEffects = { applied: BackupChanges; removed: BackupChanges };
export type BackupMode = "merge" | "replace";

export type BackupApplyReport = BackupEffects & {
  sitesWritten: number;
  fontsWritten: number;
  globalsWritten: string[];
};

const GLOBAL_KEY_MAP: Record<GlobalField, string> = {
  enabled: GLOBAL_ENABLED_KEY,
  autoEnableAllSites: AUTO_ENABLE_ALL_SITES_KEY,
  fontStack: GLOBAL_FONT_STACK_KEY,
  monoFontStack: GLOBAL_MONO_FONT_STACK_KEY,
  savedTextFontNames: SAVED_TEXT_FONT_NAMES_KEY,
  savedCodeFontNames: SAVED_CODE_FONT_NAMES_KEY,
  typography: TYPOGRAPHY_KEY,
  locale: LOCALE_STORAGE_KEY,
  theme: THEME_STORAGE_KEY,
  globalCSS: GLOBAL_CSS_KEY,
};

const GLOBAL_FIELDS = Object.keys(GLOBAL_KEY_MAP) as GlobalField[];

export async function readBackupRestoreState(): Promise<
  Record<string, unknown>
> {
  return chrome.storage.local.get(null);
}

function hasSiteCSS(settings: unknown): boolean {
  const site = settings as Partial<StoredHostSettings> | undefined;
  return typeof site?.customCSS === "string" && site.customCSS.length > 0;
}

function storedFontNames(before: Record<string, unknown>) {
  const index = before[CUSTOM_FONT_INDEX_KEY] as
    Record<string, { name?: string }> | undefined;
  const legacy = before[CUSTOM_FONTS_KEY] as typeof index;
  return index && Object.keys(index).length > 0 ? index : (legacy ?? {});
}

// The preview and storage writes use the same list of writes and stale keys.
export function planBackupRestore(
  backup: StyleShiftBackup,
  mode: BackupMode,
  before: Record<string, unknown>,
) {
  const payload: Record<string, unknown> = {};
  const globalsWritten = GLOBAL_FIELDS.filter(
    (field) => backup.globals[field] !== undefined,
  );
  for (const field of globalsWritten) {
    const key = GLOBAL_KEY_MAP[field];
    const value = backup.globals[field];
    payload[key] = field === "typography" ? normalizeTypography(value) : value;
  }

  const siteEntries = Object.entries(backup.sites);
  for (const [host, settings] of siteEntries) {
    payload[host] = settings;
  }

  const stale =
    mode === "replace"
      ? Object.keys(before).filter(
          (key) =>
            (key.startsWith("__styleshift") || isValidHostSettingsKey(key)) &&
            !(key in payload),
        )
      : [];
  const staleKeys = new Set(stale);
  const removedSites = stale.filter(isHostSettingsKey);
  const removedStylesheets: BackupChanges["stylesheets"] = removedSites.filter(
    (host) => hasSiteCSS(before[host]),
  );
  const appliedStylesheets: BackupChanges["stylesheets"] = [];
  for (const [host, settings] of siteEntries) {
    if (hasSiteCSS(settings)) appliedStylesheets.push(host);
    else if (hasSiteCSS(before[host])) removedStylesheets.push(host);
  }
  if (backup.globals.globalCSS) appliedStylesheets.push(null);
  else if (
    (staleKeys.has(GLOBAL_CSS_KEY) || backup.globals.globalCSS === "") &&
    typeof before[GLOBAL_CSS_KEY] === "string" &&
    before[GLOBAL_CSS_KEY].length > 0
  )
    removedStylesheets.push(null);

  const fonts = new Map(
    (backup.fonts ?? []).map((font) => [font.id, font.name]),
  );
  const removedSettings = GLOBAL_FIELDS.filter(
    (field): field is Exclude<GlobalField, "globalCSS"> =>
      field !== "globalCSS" && staleKeys.has(GLOBAL_KEY_MAP[field]),
  );
  const effects: BackupEffects = {
    applied: {
      sites: siteEntries.map(([host]) => host),
      stylesheets: appliedStylesheets,
      settings: globalsWritten.filter((field) => field !== "globalCSS"),
      fonts: [...fonts.values()],
    },
    removed: {
      sites: removedSites,
      stylesheets: removedStylesheets,
      settings: staleKeys.has(PREVIEW_TEXT_KEY)
        ? [...removedSettings, "previewText"]
        : removedSettings,
      fonts:
        mode === "replace"
          ? Object.entries(storedFontNames(before)).flatMap(([id, font]) =>
              fonts.has(id) ? [] : [font?.name || id],
            )
          : [],
    },
  };

  return { effects, globalsWritten, payload, stale };
}

export async function applyBackup(
  backup: StyleShiftBackup,
  mode: BackupMode,
  before?: Record<string, unknown>,
): Promise<BackupApplyReport> {
  const { effects, globalsWritten, payload, stale } = planBackupRestore(
    backup,
    mode,
    before ?? (await readBackupRestoreState()),
  );

  // Write first so interruption before cleanup leaves the incoming settings stored.
  await chrome.storage.local.set(payload);
  if (stale.length > 0) await chrome.storage.local.remove(stale);

  // Reuses updateCustomFont's existing chunking/index-merge logic, which is
  // exactly what "merge" needs (it preserves fonts the backup doesn't
  // mention). For "replace", the stale-key cleanup above already dropped the
  // previous index and every chunk, so this rebuilds from a clean slate.
  let fontsWritten = 0;
  for (const font of backup.fonts ?? []) {
    await updateCustomFont(font);
    fontsWritten++;
  }

  return {
    ...effects,
    sitesWritten: effects.applied.sites.length,
    fontsWritten,
    globalsWritten,
  };
}
