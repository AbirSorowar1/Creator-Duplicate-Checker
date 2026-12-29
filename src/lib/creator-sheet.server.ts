import { strFromU8, unzipSync } from "fflate";

import { buildRecord, findColumns, type CreatorRecord, type SheetColumns } from "./creator-match";

const SHEET_ID = "1ipqVub4usgo0zlKa5g_NEnqTEpAH1RqAYaP_jK6crzo";
const EXPORT_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=xlsx`;

/** Column positions used when a tab has no readable header row. */
const DEFAULT_COLUMNS: SheetColumns = { serial: 0, name: 1, handles: [3], contacts: [10] };
const HEADER_SEARCH_ROWS = 3;
const CHUNK_BYTES = 1 << 20;

/** Downloads the current version of the Google Sheet, every tab included. */
export async function downloadCreatorSheet(): Promise<Uint8Array> {
  let response = await fetch(EXPORT_URL, { signal: AbortSignal.timeout(30_000) });
  if (response.status === 429 || response.status >= 500) {
    await response.body?.cancel();
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    response = await fetch(EXPORT_URL, { signal: AbortSignal.timeout(30_000) });
  }
  if (!response.ok) throw new Error(`Google Sheet export failed [${response.status}]`);

  const bytes = new Uint8Array(await response.arrayBuffer());
  // A sheet that is no longer shared answers with a sign-in page instead of a file.
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("Google Sheet export is not a spreadsheet file; check the sharing setting");
  }
  return bytes;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function unescapeXml(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code: string) => {
    if (code.startsWith("#")) {
      const hex = code[1]?.toLowerCase() === "x";
      return String.fromCodePoint(parseInt(code.slice(hex ? 2 : 1), hex ? 16 : 10));
    }
    return ENTITIES[code] ?? whole;
  });
}

function attribute(tag: string, name: string): string {
  return unescapeXml(tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1] ?? "");
}

function columnIndex(letters: string): number {
  let index = 0;
  for (const letter of letters) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function textOf(xml: string): string {
  let text = "";
  for (const m of xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) text += m[1] ?? "";
  return unescapeXml(text);
}

function readRelations(xml: string): Map<string, string> {
  const targets = new Map<string, string>();
  for (const [tag] of xml.matchAll(/<Relationship\s[^>]*>/g)) {
    targets.set(attribute(tag, "Id"), attribute(tag, "Target"));
  }
  return targets;
}

/** Web addresses behind cell text: row number -> column index -> address. */
function readHyperlinks(xml: string, relations: Map<string, string>) {
  const rows = new Map<number, Map<number, string>>();
  for (const [tag] of xml.matchAll(/<hyperlink\s[^>]*>/g)) {
    const target = relations.get(attribute(tag, "r:id"));
    const ref = attribute(tag, "ref").match(/^([A-Z]+)(\d+)/);
    // Links to the user's own Google Sheets are notes, not creator profiles.
    if (!target || !/^https?:\/\/(?!docs\.google\.)/i.test(target) || !ref?.[1]) continue;
    const row = Number(ref[2]);
    const cells = rows.get(row) ?? new Map<number, string>();
    cells.set(columnIndex(ref[1]), target);
    rows.set(row, cells);
  }
  return rows;
}

function parseCells(rowXml: string, sharedStrings: string[]): string[] {
  const cells: string[] = [];
  for (const m of rowXml.matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const [, letters, attributes, content] = m;
    if (!letters || !content) continue;
    const type = attribute(attributes ?? "", "t");
    const value = content.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1] ?? "";
    if (type === "s") cells[columnIndex(letters)] = sharedStrings[Number(value)] ?? "";
    else if (type === "inlineStr") cells[columnIndex(letters)] = textOf(content);
    else if (type === "str") cells[columnIndex(letters)] = unescapeXml(value);
    // Numbers can be stored as 1.0 or 8.8E12.
    else if (value) cells[columnIndex(letters)] = String(Number(value));
  }
  return Array.from(cells, (cell) => cell ?? "");
}

/** Yields rows piece by piece so a large tab is never held as one text. */
function* readRows(bytes: Uint8Array, sharedStrings: string[]) {
  const decoder = new TextDecoder();
  let pending = "";
  for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
    pending += decoder.decode(bytes.subarray(start, start + CHUNK_BYTES), { stream: true });
    const parts = pending.split("</row>");
    pending = parts.pop() ?? "";
    for (const part of parts) {
      const rowXml = part.slice(part.lastIndexOf("<row "));
      const row = Number(attribute(rowXml.slice(0, rowXml.indexOf(">")), "r"));
      yield { row, cells: parseCells(rowXml, sharedStrings) };
    }
  }
}

/** Reads every creator row from every tab, one tab at a time. */
export function* readCreatorRecords(xlsx: Uint8Array): Generator<CreatorRecord> {
  const book = unzipSync(xlsx, {
    filter: (f) =>
      ["xl/workbook.xml", "xl/sharedStrings.xml", "xl/_rels/workbook.xml.rels"].includes(f.name),
  });
  const textFile = (files: Record<string, Uint8Array>, name: string) => {
    const bytes = files[name];
    return bytes ? strFromU8(bytes) : "";
  };

  const sharedStrings = Array.from(
    textFile(book, "xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g),
    (m) => textOf(m[1] ?? ""),
  );
  const sheetFiles = readRelations(textFile(book, "xl/_rels/workbook.xml.rels"));
  const sheetTags = Array.from(
    textFile(book, "xl/workbook.xml").matchAll(/<sheet\s[^>]*>/g),
    (m) => m[0],
  );
  if (!sheetTags.length) throw new Error("The Google Sheet export has no tabs");

  for (const tag of sheetTags) {
    const sheetName = attribute(tag, "name").trim();
    const file = sheetFiles.get(attribute(tag, "r:id"))?.replace(/^\/?(xl\/)?/, "");
    if (!file) throw new Error(`Tab "${sheetName}" is missing from the export`);
    const sheetPath = `xl/${file}`;
    const relationsPath = `xl/${file.replace(/([^/]+)$/, "_rels/$1.rels")}`;

    const files = unzipSync(xlsx, { filter: (f) => [sheetPath, relationsPath].includes(f.name) });
    const bytes = files[sheetPath];
    if (!bytes) throw new Error(`Tab "${sheetName}" is missing from the export`);

    const dataEnd = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).lastIndexOf(
      "</sheetData>",
    );
    const hyperlinks = readHyperlinks(
      strFromU8(bytes.subarray(Math.max(0, dataEnd))),
      readRelations(textFile(files, relationsPath)),
    );

    let columns: SheetColumns | null = null;
    for (const { row, cells } of readRows(bytes, sharedStrings)) {
      if (!columns && row <= HEADER_SEARCH_ROWS) {
        columns = findColumns(cells);
        if (columns || row === 1) continue;
      }
      const record = buildRecord(
        sheetName,
        row,
        cells,
        hyperlinks.get(row),
        columns ?? DEFAULT_COLUMNS,
      );
      if (record) yield record;
    }
  }
}
