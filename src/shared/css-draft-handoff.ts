const KEY_PREFIX = "__styleshiftCssDraft:";
const HASH_PREFIX = "#css-draft=";
const HANDOFF_TTL_MS = 5 * 60 * 1_000;
const TOKEN_PATTERN = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export type CssDraftHandoff = {
  site?: { host: string; css: string };
  global?: string;
};

type StoredHandoff = CssDraftHandoff & { expiresAt: number };

export function cssDraftHandoffToken(hash: string): string | null {
  return hash.startsWith(HASH_PREFIX) ? hash.slice(HASH_PREFIX.length) : null;
}

export async function storeCssDraftHandoff(
  drafts: CssDraftHandoff,
): Promise<string> {
  const storage = chrome.storage.session;
  const entries = (await storage.get(null)) as Record<string, StoredHandoff>;
  const now = Date.now();
  // Sweep abandoned handoffs that were never opened.
  const expired = Object.entries(entries)
    .filter(
      ([key, entry]) => key.startsWith(KEY_PREFIX) && !(entry?.expiresAt > now),
    )
    .map(([key]) => key);
  if (expired.length > 0) await storage.remove(expired);

  const token = crypto.randomUUID();
  const entry: StoredHandoff = { ...drafts, expiresAt: now + HANDOFF_TTL_MS };
  await storage.set({ [KEY_PREFIX + token]: entry });
  return HASH_PREFIX + token;
}

export async function readCssDraftHandoff(
  token: string,
): Promise<CssDraftHandoff | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const storage = chrome.storage.session;
  const key = KEY_PREFIX + token;
  const { [key]: entry } = (await storage.get(key)) as Record<
    string,
    StoredHandoff | undefined
  >;
  if (!entry) return null;
  if (!(entry.expiresAt > Date.now())) {
    await storage.remove(key);
    return null;
  }
  return entry;
}

export async function discardCssDraftHandoff(token: string): Promise<void> {
  if (TOKEN_PATTERN.test(token)) {
    await chrome.storage.session.remove(KEY_PREFIX + token);
  }
}
