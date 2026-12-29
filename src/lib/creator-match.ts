/** Matching rules for creators: links, handles, emails and phone numbers. */

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /\+?\d[\d\s\-().]{5,}\d/g;
const URL_RE = /https?:\/\/[^\s,;|]+/gi;

const PLATFORM_ALIASES: Record<string, string> = {
  twitter: "x",
  fb: "facebook",
  youtu: "youtube",
};

/** First path parts that are not a username: the rest of the path tells the links apart. */
const NOT_A_USERNAME = new Set([
  "p",
  "reel",
  "reels",
  "stories",
  "explore",
  "tv",
  "watch",
  "share",
  "hashtag",
  "in",
  "company",
  "groups",
  "pages",
  "add",
  "shorts",
  "story.php",
  "permalink.php",
  "photo",
  "photo.php",
  "video",
  "videos",
]);

export interface LinkKey {
  platform: string;
  id: string;
}

export interface CreatorRecord {
  sheet: string;
  serial: string;
  row: number;
  name: string;
  handle: string;
  links: Set<string>;
  handles: Set<string>;
  emails: Set<string>;
  phones: Set<string>;
}

export interface CreatorQuery {
  link: LinkKey | null;
  emails: Set<string>;
  phones: Set<string>;
}

export interface CreatorMatch {
  sheet: string;
  serial: string;
  row: number;
  name: string;
  handle: string;
  matchType: string;
  matchedOn: string;
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function linkToString(key: LinkKey): string {
  return `${key.platform}/${key.id}`;
}

export function parseLink(text: string): LinkKey | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, "");
  const hostParts = host.split(".");
  const domain = hostParts.at(-2);
  if (!domain) return null;
  const platform = PLATFORM_ALIASES[domain] ?? domain;

  const path = url.pathname.split("/").filter(Boolean).map(decode);
  const first = path[0];
  if (!first) return null;
  const firstLower = first.toLowerCase();
  const second = path[1];
  const key = (id: string): LinkKey => ({ platform, id });

  if (platform === "facebook") {
    const id = url.searchParams.get("id");
    if (firstLower === "profile.php" && id) return key(`id:${id}`);
    if (firstLower === "people" && path[2]) return key(`id:${path[2]}`);
    const pageId = firstLower === "p" ? second?.match(/-(\d{6,})$/)?.[1] : undefined;
    if (pageId) return key(`id:${pageId}`);
    if (/^\d{6,}$/.test(first)) return key(`id:${first}`);
  }

  if (platform === "youtube" && second && ["channel", "c", "user"].includes(firstLower)) {
    return key(second.toLowerCase());
  }

  // Share codes differ only by letter case, so they keep it.
  if (firstLower === "share") return second ? key(["share", ...path.slice(1)].join("/")) : null;

  if (NOT_A_USERNAME.has(firstLower)) {
    const ref = ["v", "story_fbid", "fbid"].map((p) => url.searchParams.get(p)).find(Boolean);
    const parts = ref ? [...path, ref] : path;
    return parts.length > 1 ? key(parts.join("/").toLowerCase()) : null;
  }

  return key(first.replace(/^@+/, "").toLowerCase());
}

export function normalizeHandle(text: string): string {
  const handle = text
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/^[/ ]+|[/ ]+$/g, "");
  return ["none", "nan", "n/a", "-"].includes(handle) ? "" : handle;
}

export function extractEmails(text: string): Set<string> {
  // NFKC turns decorative letters (𝘢𝘣𝘤) into plain ones.
  return new Set((text.normalize("NFKC").match(EMAIL_RE) ?? []).map((e) => e.toLowerCase()));
}

export function extractPhones(text: string): Set<string> {
  const phones = new Set<string>();
  for (const match of text.normalize("NFKC").match(PHONE_RE) ?? []) {
    const digits = match.replace(/\D/g, "");
    // The last 10 digits are the same with or without a country code.
    if (digits.length >= 7 && digits.length <= 15) phones.add(digits.slice(-10));
  }
  return phones;
}

export interface SheetColumns {
  serial: number;
  name: number;
  handles: number[];
  contacts: number[];
}

/** Finds the columns from a header row, or returns null when the row is not a header. */
export function findColumns(cells: string[]): SheetColumns | null {
  const header = cells.map((c) => (c ?? "").trim().toLowerCase());
  const indexes = (re: RegExp) => header.flatMap((h, i) => (re.test(h) ? [i] : []));

  const handles = indexes(/handle|username/);
  const name = header.findIndex((h) => /\bname\b/.test(h) && !/handle|username/.test(h));
  if (name < 0) return null;
  return {
    serial: Math.max(
      0,
      header.findIndex((h) => /^(sl|serial)\b/.test(h)),
    ),
    name,
    handles,
    contacts: indexes(/contact|contract|email|phone/),
  };
}

export function buildRecord(
  sheet: string,
  row: number,
  cells: string[],
  hyperlinks: Map<number, string> | undefined,
  columns: SheetColumns,
): CreatorRecord | null {
  if (!cells.some((c) => c?.trim())) return null;

  const record: CreatorRecord = {
    sheet,
    row,
    serial: cells[columns.serial]?.trim() ?? "",
    name: cells[columns.name]?.trim() ?? "",
    handle: cells[columns.handles[0] ?? -1]?.trim() ?? "",
    links: new Set(),
    handles: new Set(),
    emails: new Set(),
    phones: new Set(),
  };

  cells.forEach((cell, i) => {
    const text = cell?.trim();
    if (!text) return;

    // A cell can show "Instagram" while the address sits behind the text.
    const urls = text.match(URL_RE) ?? [hyperlinks?.get(i) ?? ""];
    for (const url of urls) {
      const key = parseLink(url);
      if (key) record.links.add(linkToString(key));
    }
    if (columns.handles.includes(i)) {
      const handle = normalizeHandle(text);
      if (handle) record.handles.add(handle);
    }
    if (text.includes("@")) for (const e of extractEmails(text)) record.emails.add(e);
    if (columns.contacts.includes(i)) for (const p of extractPhones(text)) record.phones.add(p);
  });

  return record;
}

export function matchRecord(record: CreatorRecord, query: CreatorQuery): CreatorMatch | null {
  const types: string[] = [];
  const reasons: string[] = [];

  if (query.link) {
    const link = linkToString(query.link);
    if (record.links.has(link)) {
      types.push("Exact link");
      reasons.push(`link ${link}`);
    } else if (record.handles.has(query.link.id)) {
      types.push("Handle only (verify)");
      reasons.push(`handle ${query.link.id}`);
    }
  }

  const emails = [...query.emails].filter((e) => record.emails.has(e)).sort();
  if (emails.length) {
    types.push("Email");
    reasons.push(`email ${emails.join(", ")}`);
  }
  const phones = [...query.phones].filter((p) => record.phones.has(p)).sort();
  if (phones.length) {
    types.push("Phone");
    reasons.push(`phone ${phones.join(", ")}`);
  }

  if (!types.length) return null;
  return {
    sheet: record.sheet,
    serial: record.serial,
    row: record.row,
    name: record.name,
    handle: record.handle,
    matchType: types.join(" + "),
    matchedOn: reasons.join("; "),
  };
}
