import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import {
  extractEmails,
  extractPhones,
  linkToString,
  matchRecord,
  parseLink,
} from "@/lib/creator-match";
import { readCreatorRecords } from "@/lib/creator-sheet.server";

const key = (link: string) => {
  const parsed = parseLink(link);
  return parsed && linkToString(parsed);
};

describe("same creator, different link spelling", () => {
  it.each([
    ["https://www.instagram.com/Some.User/?utm_source=x", "instagram.com/some.user"],
    ["https://m.facebook.com/profile.php?id=12345678", "https://facebook.com/people/A-B/12345678/"],
    ["https://facebook.com/12345678", "https://facebook.com/people/A-B/12345678/"],
    ["https://twitter.com/abc", "https://x.com/@abc"],
  ])("%s = %s", (a, b) => {
    expect(key(a)).not.toBeNull();
    expect(key(a)).toBe(key(b));
  });
});

describe("different creators stay different", () => {
  it.each([
    ["https://www.facebook.com/share/1FNKyQH4Rs/", "https://www.facebook.com/share/18abcDEF/"],
    ["https://www.linkedin.com/in/one", "https://www.linkedin.com/in/two"],
    ["https://www.tiktok.com/@same", "https://www.instagram.com/same"],
  ])("%s != %s", (a, b) => {
    expect(key(a)).not.toBe(key(b));
  });
});

it("rejects text that is not a profile link", () => {
  expect(parseLink("https://www.instagram.com/")).toBeNull();
  expect(parseLink("hello")).toBeNull();
});

function workbook(rows: string[][], hyperlink?: { ref: string; target: string }) {
  const cell = (v: string, r: number, c: number) =>
    `<c r="${String.fromCharCode(65 + c)}${r}" t="str"><v>${v}</v></c>`;
  const sheet = `<worksheet><sheetData>${rows
    .map((row, i) => `<row r="${i + 1}">${row.map((v, c) => cell(v, i + 1, c)).join("")}</row>`)
    .join("")}</sheetData>${
    hyperlink ? `<hyperlinks><hyperlink r:id="h1" ref="${hyperlink.ref}"/></hyperlinks>` : ""
  }</worksheet>`;
  return zipSync({
    "xl/workbook.xml": strToU8('<sheets><sheet name="A &amp; B" r:id="rId1"/></sheets>'),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>',
    ),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
    "xl/worksheets/_rels/sheet1.xml.rels": strToU8(
      `<Relationship Id="h1" Target="${hyperlink?.target ?? ""}"/>`,
    ),
  });
}

const HEADER = ["SL", "Creator Name", "Social Media Handle", "Social Media Links", "Contact Info"];

function check(xlsx: Uint8Array, link: string, contact = "") {
  const query = {
    link: parseLink(link),
    emails: extractEmails(contact),
    phones: extractPhones(contact),
  };
  return [...readCreatorRecords(xlsx)].flatMap((r) => matchRecord(r, query) ?? []);
}

describe("checking against the sheet", () => {
  const old = ["1", "Old", "@old", "https://instagram.com/old", "old@mail.com / +880 1712-345678"];
  const added = ["2", "New", "@new", "https://instagram.com/new", "DM"];

  it("finds old rows, and new rows once the sheet has them", () => {
    const before = workbook([HEADER, old]);
    const after = workbook([HEADER, old, added]);
    expect(check(before, "instagram.com/new")).toEqual([]);
    expect(check(after, "instagram.com/new")).toMatchObject([
      { sheet: "A & B", serial: "2", row: 3 },
    ]);
    expect(check(after, "instagram.com/old")).toMatchObject([
      { name: "Old", row: 2, matchType: "Exact link" },
    ]);
  });

  it("matches by handle, email and phone", () => {
    const xlsx = workbook([HEADER, old]);
    expect(check(xlsx, "tiktok.com/@old")[0]?.matchType).toBe("Handle only (verify)");
    expect(check(xlsx, "", "OLD@mail.com")[0]?.matchType).toBe("Email");
    expect(check(xlsx, "", "01712345678")[0]?.matchType).toBe("Phone");
  });

  it("reads the address behind a cell that only says Instagram", () => {
    const xlsx = workbook([HEADER, ["1", "Hidden", "", "Instagram", "DM"]], {
      ref: "D2",
      target: "https://www.instagram.com/hidden/",
    });
    expect(check(xlsx, "instagram.com/hidden")[0]?.matchType).toBe("Exact link");
  });
});
