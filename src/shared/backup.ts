// Export/import format for StyleShift's settings. Pure - no chrome.* access,
// so the whitelist-copy validation below is unit-testable without a storage
// stub and can never accidentally read or write real storage itself.
//
// The single most important rule here: a parsed backup is copied field by
// field into known-shape objects (sanitizeSettings, the globals allowlist in
// parseBackup) and never spread wholesale into anything that gets written to
// storage. A crafted "site" key of e.g. "__styleshift_enabled__" must never
// reach chrome.storage.local.set - that is the whole reason isHostSettingsKey
// exists and why every site key is checked against it before being trusted.

import { DEFAULT_LOCALE, isLocaleCode, type LocaleCode } from "./i18n/locales";
import { translate } from "./i18n/translations";
import { isThemePref, type ThemePref } from "./theme";
import {
  DEFAULT_SETTINGS,
  fontFormatHint,
  isValidFontFormat,
  normalizeRuleHostname,
  normalizeTypography,
  type CustomFont,
  type StoredHostSettings,
  type TypographySettings,
} from "./style-core";

export const BACKUP_FORMAT = "styleshift-backup";
export const BACKUP_VERSION = 1;

export type BackupFont = CustomFont;

export type StyleShiftBackupGlobals = {
  enabled?: boolean;
  autoEnableAllSites?: boolean;
  fontStack?: string[];
  monoFontStack?: string[];
  savedTextFontNames?: string[];
  savedCodeFontNames?: string[];
  typography?: TypographySettings;
  locale?: LocaleCode;
  theme?: ThemePref;
  globalCSS?: string;
};

export type StyleShiftBackup = {
  format: typeof BACKUP_FORMAT;
  version: number;
  exportedAt: string;
  appVersion?: string;
  globals: StyleShiftBackupGlobals;
  sites: Record<string, StoredHostSettings>;
  /** Omitted entirely (not []) in settings-only exports. */
  fonts?: BackupFont[];
};

export type BuildBackupInput = {
  globals: StyleShiftBackupGlobals;
  sites: Record<string, StoredHostSettings>;
  fonts?: BackupFont[];
  appVersion?: string;
  now?: Date;
};

export function buildBackup(input: BuildBackupInput): StyleShiftBackup {
  const backup: StyleShiftBackup = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: (input.now ?? new Date()).toISOString(),
    globals: input.globals,
    sites: input.sites,
  };

  if (input.appVersion) {
    backup.appVersion = input.appVersion;
  }
  if (input.fonts) {
    backup.fonts = input.fonts;
  }

  return backup;
}

export function serializeBackup(backup: StyleShiftBackup): string {
  return JSON.stringify(backup, null, 2);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function backupFilename(now: Date = new Date()): string {
  return `styleshift-backup-${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}.json`;
}

// Every non-host storage key StyleShift writes is prefixed this way -
// GLOBAL_*, TYPOGRAPHY_KEY, LOCALE_STORAGE_KEY, THEME_STORAGE_KEY,
// AUTO_ENABLE_ALL_SITES_KEY, CUSTOM_FONT* (index and chunk keys alike).
// Anything else is a per-host settings record.
const RESERVED_KEY_PREFIX = "__styleshift";

export function isHostSettingsKey(key: string): boolean {
  return !key.startsWith(RESERVED_KEY_PREFIX);
}

const MAX_SITES = 5000;
const HOSTNAME_KEY_PATTERN = /^[a-z0-9][a-z0-9.\-_]{0,252}$/i;
const IPV6_HOST_KEY_PATTERN = /^\[[0-9a-f:.]+\]$/i;

function normalizeHostSettingsKey(key: string): string | null {
  if (!isHostSettingsKey(key)) return null;
  const host = normalizeRuleHostname(key);
  if (HOSTNAME_KEY_PATTERN.test(host)) return host;
  if (!IPV6_HOST_KEY_PATTERN.test(key)) return null;

  try {
    // Match the bracketed hostname written by the popup and Add site.
    return new URL(`http://${key}`).hostname;
  } catch {
    return null;
  }
}

// isHostSettingsKey alone is a tautology of "not the reserved prefix" - true
// for any non-__styleshift string, arrays included. This is the actual shape
// check callers need when they must tell a real per-host record apart from
// an arbitrary key (e.g. replace-mode cleanup deciding what it owns).
export function isValidHostSettingsKey(key: string): boolean {
  return normalizeHostSettingsKey(key) !== null;
}

function sanitizeStringField(
  value: unknown,
  fallback: string,
  maxLength: number,
): string {
  if (typeof value !== "string") {
    return fallback;
  }
  return value.length > maxLength ? value.slice(0, maxLength) : value;
}

// Matches the `!== false` convention already used throughout storage.ts:
// only an explicit boolean `false` flips the result away from the default -
// a truthy-looking string, a number, or an absent field all read as default.
function sanitizeBooleanField(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

// The ONLY path a parsed "site" object takes on its way into storage. Every
// field is type-checked and defaulted individually - never `{...raw}`.
export function sanitizeSettings(raw: unknown): StoredHostSettings {
  const source = (raw && typeof raw === "object" ? raw : {}) as Partial<
    Record<keyof StoredHostSettings, unknown>
  >;

  return {
    fontFamily: sanitizeStringField(
      source.fontFamily,
      DEFAULT_SETTINGS.fontFamily,
      2000,
    ),
    monoFontFamily: sanitizeStringField(
      source.monoFontFamily,
      DEFAULT_SETTINGS.monoFontFamily,
      2000,
    ),
    fontEnabled: sanitizeBooleanField(
      source.fontEnabled,
      DEFAULT_SETTINGS.fontEnabled,
    ),
    cssEnabled: sanitizeBooleanField(
      source.cssEnabled,
      DEFAULT_SETTINGS.cssEnabled,
    ),
    customCSS:
      typeof source.customCSS === "string"
        ? source.customCSS
        : DEFAULT_SETTINGS.customCSS,
    includeSubdomains: sanitizeBooleanField(
      source.includeSubdomains,
      DEFAULT_SETTINGS.includeSubdomains,
    ),
    ...(source.inheritCSS === true ? { inheritCSS: true } : {}),
  };
}

const BASE64_PATTERN = /^[A-Za-z0-9+/=]*$/;

function warningIdentifier(value: string): string {
  const text = value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "").trim();
  return text.length > 160 ? `${text.slice(0, 159)}…` : text;
}

function sanitizeFonts(
  raw: unknown[],
  locale: LocaleCode,
): {
  fonts: BackupFont[];
  warnings: string[];
} {
  const fonts: BackupFont[] = [];
  const warnings: string[] = [];
  let dropped = 0;

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") {
      dropped++;
      continue;
    }

    const font = entry as Record<string, unknown>;
    const id = typeof font.id === "string" ? font.id : "";
    const name = typeof font.name === "string" ? font.name : "";
    const format =
      typeof font.format === "string" ? font.format.toLowerCase() : "";
    const data = typeof font.data === "string" ? font.data : "";

    const invalidMetadata =
      !id ||
      !name ||
      (font.mimeType !== undefined && typeof font.mimeType !== "string");
    const validFormat = isValidFontFormat(format);
    if (
      invalidMetadata ||
      !validFormat ||
      !data ||
      !BASE64_PATTERN.test(data)
    ) {
      const displayName = warningIdentifier(name);
      const displayId = warningIdentifier(id);
      if (displayName || displayId) {
        const label =
          displayName && displayId && displayName !== displayId
            ? `${displayName} (${displayId})`
            : displayName || displayId;
        warnings.push(
          translate(
            locale,
            invalidMetadata
              ? "backup.invalidFontMetadata"
              : !validFormat
                ? "backup.invalidFontFormat"
                : "backup.invalidFontData",
            { label },
          ),
        );
      } else {
        dropped++;
      }
      continue;
    }

    // Restore the same payloads that uploads can save in chunked local storage.
    // Some browsers leave File.type empty even for decodable fonts.
    const mimeType =
      typeof font.mimeType === "string" && font.mimeType
        ? font.mimeType
        : fontFormatHint(format).mimeType;
    fonts.push({ id, name, format, mimeType, data });
  }

  if (dropped > 0)
    warnings.push(translate(locale, "backup.droppedFonts", { count: dropped }));
  return { fonts, warnings };
}

export type BackupParseResult =
  | { ok: true; backup: StyleShiftBackup; warnings: string[] }
  | {
      ok: false;
      error: "invalid-json" | "not-a-backup" | "unsupported-version";
    };

function sanitizeGlobals(
  raw: unknown,
  locale: LocaleCode,
): {
  globals: StyleShiftBackupGlobals;
  warnings: string[];
} {
  const globals: StyleShiftBackupGlobals = {};
  const warnings: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    if (raw !== undefined)
      warnings.push(
        translate(locale, "backup.invalidEntry", {
          label: translate(locale, "tabs.settings"),
        }),
      );
    return { globals, warnings };
  }
  const source = raw as Record<string, unknown>;

  for (const [field, label] of [
    ["enabled", "settings.enableStyleShift"],
    ["autoEnableAllSites", "options.newSites"],
  ] as const) {
    const value = source[field];
    if (typeof value === "boolean") globals[field] = value;
    else if (value !== undefined) {
      warnings.push(
        translate(locale, "backup.invalidEntry", {
          label: translate(locale, label),
        }),
      );
    }
  }
  if (
    Array.isArray(source.fontStack) &&
    source.fontStack.every((f) => typeof f === "string")
  ) {
    globals.fontStack = source.fontStack as string[];
  } else if (source.fontStack !== undefined) {
    warnings.push(translate(locale, "backup.invalidFontStack"));
  }
  if (
    Array.isArray(source.monoFontStack) &&
    source.monoFontStack.every((f) => typeof f === "string")
  ) {
    globals.monoFontStack = source.monoFontStack as string[];
  } else if (source.monoFontStack !== undefined) {
    warnings.push(translate(locale, "backup.invalidMonoFontStack"));
  }
  for (const [field, label] of [
    ["savedTextFontNames", "options.importSavedTextFonts"],
    ["savedCodeFontNames", "options.importSavedCodeFonts"],
  ] as const) {
    const names = source[field];
    if (
      Array.isArray(names) &&
      names.every((name) => typeof name === "string")
    ) {
      globals[field] = names;
    } else if (names !== undefined) {
      warnings.push(
        translate(locale, "backup.invalidEntry", {
          label: translate(locale, label),
        }),
      );
    }
  }
  if (source.typography !== undefined) {
    globals.typography = normalizeTypography(source.typography);
  }
  if (isLocaleCode(source.locale)) {
    globals.locale = source.locale;
  } else if (source.locale !== undefined) {
    warnings.push(translate(locale, "backup.invalidLocale"));
  }
  if (isThemePref(source.theme)) {
    globals.theme = source.theme;
  } else if (source.theme !== undefined) {
    warnings.push(translate(locale, "backup.invalidTheme"));
  }
  if (typeof source.globalCSS === "string") {
    globals.globalCSS = source.globalCSS;
  } else if (source.globalCSS !== undefined) {
    warnings.push(translate(locale, "backup.invalidGlobalCss"));
  }

  return { globals, warnings };
}

export function parseBackup(
  text: string,
  locale: LocaleCode = DEFAULT_LOCALE,
): BackupParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "invalid-json" };
  }

  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "not-a-backup" };
  }

  const obj = raw as Record<string, unknown>;
  if (obj.format !== BACKUP_FORMAT) {
    return { ok: false, error: "not-a-backup" };
  }
  if (typeof obj.version !== "number" || obj.version > BACKUP_VERSION) {
    return { ok: false, error: "unsupported-version" };
  }

  const warnings: string[] = [];

  const { globals, warnings: globalWarnings } = sanitizeGlobals(
    obj.globals,
    locale,
  );
  warnings.push(...globalWarnings);

  const hasSiteMap =
    obj.sites && typeof obj.sites === "object" && !Array.isArray(obj.sites);
  const rawSites = (hasSiteMap ? obj.sites : {}) as Record<string, unknown>;
  if (!hasSiteMap && obj.sites !== undefined) {
    warnings.push(
      translate(locale, "backup.invalidEntry", {
        label: translate(locale, "options.navSites"),
      }),
    );
  }
  const sites: Record<string, StoredHostSettings> = {};
  const sourceKeys = new Map<string, string>();
  let acceptedSites = 0;
  let droppedSites = 0;

  for (const [key, value] of Object.entries(rawSites)) {
    const label = warningIdentifier(key);
    if (acceptedSites >= MAX_SITES) {
      if (label)
        warnings.push(
          translate(locale, "backup.siteOverLimit", {
            label,
            limit: MAX_SITES,
          }),
        );
      else droppedSites++;
      continue;
    }
    const host = normalizeHostSettingsKey(key);
    if (host === null) {
      if (label)
        warnings.push(translate(locale, "backup.invalidSiteKey", { label }));
      else droppedSites++;
      continue;
    }
    // A legacy dotted key is a fallback when both names occur in a backup.
    if (key.endsWith(".") && Object.hasOwn(rawSites, host)) {
      warnings.push(
        translate(locale, "backup.duplicateSite", { label, kept: host }),
      );
      continue;
    }
    const previousKey = sourceKeys.get(host);
    if (previousKey !== undefined) {
      warnings.push(
        translate(locale, "backup.duplicateSite", {
          label: warningIdentifier(previousKey),
          kept: label,
        }),
      );
    }
    sites[host] = sanitizeSettings(value);
    sourceKeys.set(host, key);
    acceptedSites++;
  }

  if (droppedSites > 0) {
    warnings.push(
      translate(locale, "backup.droppedSites", {
        count: droppedSites,
        limit: MAX_SITES,
      }),
    );
  }

  let fonts: BackupFont[] | undefined;
  if (Array.isArray(obj.fonts)) {
    const sanitized = sanitizeFonts(obj.fonts, locale);
    fonts = sanitized.fonts;
    for (const warning of sanitized.warnings) warnings.push(warning);
  } else if (obj.fonts !== undefined) {
    warnings.push(
      translate(locale, "backup.invalidEntry", {
        label: translate(locale, "fonts.customFonts"),
      }),
    );
  }

  const backup: StyleShiftBackup = {
    format: BACKUP_FORMAT,
    version: obj.version,
    exportedAt:
      typeof obj.exportedAt === "string"
        ? obj.exportedAt
        : new Date().toISOString(),
    globals,
    sites,
  };
  if (typeof obj.appVersion === "string") {
    backup.appVersion = obj.appVersion;
  }
  if (fonts) {
    backup.fonts = fonts;
  }

  return { ok: true, backup, warnings };
}
