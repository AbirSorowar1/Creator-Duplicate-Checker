import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import {
  extractEmails,
  extractPhones,
  matchRecord,
  parseLink,
  type CreatorMatch,
} from "./creator-match";
import { downloadCreatorSheet, readCreatorRecords } from "./creator-sheet.server";

type CheckResult = { ok: true; matches: CreatorMatch[] } | { ok: false };

/** Checks one creator against the Google Sheet as it is right now. */
export const checkCreator = createServerFn({ method: "POST" })
  .inputValidator((data) =>
    z.object({ link: z.string().max(2000), contact: z.string().max(500) }).parse(data),
  )
  .handler(async ({ data }): Promise<CheckResult> => {
    const query = {
      link: parseLink(data.link),
      emails: extractEmails(data.contact),
      phones: extractPhones(data.contact),
    };

    try {
      const matches: CreatorMatch[] = [];
      let rows = 0;
      for (const record of readCreatorRecords(await downloadCreatorSheet())) {
        rows += 1;
        const match = matchRecord(record, query);
        if (match) matches.push(match);
      }
      // An unreadable sheet must never look like "not duplicate".
      if (!rows) throw new Error("No creator rows found in the Google Sheet");
      return { ok: true, matches };
    } catch (error) {
      console.error("Creator check failed:", error);
      return { ok: false };
    }
  });
