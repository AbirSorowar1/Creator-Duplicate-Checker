import { useMutation } from "@tanstack/react-query";
import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { CircleCheck, CircleX, Loader2, TriangleAlert } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { checkCreator } from "@/lib/check-creator.functions";
import {
  extractEmails,
  extractPhones,
  linkToString,
  parseLink,
  type CreatorMatch,
} from "@/lib/creator-match";
import { downloadHistory, type HistoryEntry } from "@/lib/history-csv";
import { cn } from "@/lib/utils";

const TITLE = "Creator Duplicate Checker";
const DESCRIPTION = "Paste a social media link to check if the creator is already in the database.";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: TITLE },
      { name: "description", content: DESCRIPTION },
      { property: "og:title", content: TITLE },
      { property: "og:description", content: DESCRIPTION },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: CheckerPage,
});

interface Result {
  input: string;
  matches: CreatorMatch[];
  earlier: { no: number; times: number } | null;
}

function CheckerPage() {
  const hydrated = useHydrated();
  const check = useMutation({ mutationFn: useServerFn(checkCreator) });
  const linkInput = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState("");
  const [contact, setContact] = useState("");
  const [warning, setWarning] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (check.isPending) return;
    setWarning("");
    setResult(null);

    const input = { link: link.trim(), contact: contact.trim() };
    const linkKey = parseLink(input.link);
    const contacts = [...extractEmails(input.contact), ...extractPhones(input.contact)].sort();

    if (input.link && !linkKey) {
      setWarning("Could not read that link. Please check it and try again.");
      return;
    }
    if (!linkKey && !contacts.length) {
      setWarning("Please enter a social media link (or a valid email / phone number).");
      return;
    }

    const response = await check.mutateAsync({ data: input }).catch(() => null);
    if (!response?.ok) {
      setWarning(
        "Could not read the Google Sheet, so this creator was not checked. Please try again.",
      );
      return;
    }

    const { matches } = response;
    const key = linkKey ? linkToString(linkKey) : `contact:${contacts.join(",")}`;
    const earlier = history.filter((h) => h.key === key);
    const first = earlier[0];

    setResult({
      input: [input.link, input.contact].filter(Boolean).join(" · "),
      matches,
      earlier: first ? { no: first.no, times: earlier.length + 1 } : null,
    });
    setHistory([
      ...history,
      {
        key,
        no: history.length + 1,
        link: input.link,
        contact: input.contact,
        result: matches.length ? "DUPLICATE" : "NOT DUPLICATE",
        foundIn: matches
          .map((m) => `${m.sheet} (${m.serial ? `SL ${m.serial}, ` : ""}Row ${m.row})`)
          .join("; "),
        repeated: earlier.length > 0,
      },
    ]);
    setLink("");
    setContact("");
    linkInput.current?.focus();
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-16">
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{TITLE}</h1>
      <p className="mt-2 text-muted-foreground">
        Paste a social media link (contact info is optional) to check if the creator is already in
        the database.
      </p>

      <form
        onSubmit={submit}
        noValidate
        className="mt-8 grid gap-4 rounded-lg border bg-card p-4 sm:p-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)_auto] md:items-end"
      >
        <div className="grid gap-2">
          <Label htmlFor="link">Social media link</Label>
          <Input
            id="link"
            ref={linkInput}
            className="h-11"
            type="url"
            autoComplete="off"
            maxLength={2000}
            placeholder="https://www.instagram.com/username/"
            value={link}
            onChange={(e) => setLink(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="contact">Contact info (optional)</Label>
          <Input
            id="contact"
            className="h-11"
            autoComplete="off"
            maxLength={500}
            placeholder="email or phone number"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
          />
        </div>
        <Button type="submit" className="h-11 px-8" disabled={!hydrated || check.isPending}>
          {check.isPending && <Loader2 className="animate-spin" aria-hidden />}
          {check.isPending ? "Checking" : "Check"}
        </Button>
      </form>

      <div aria-live="polite" className="mt-6 grid gap-4 empty:hidden">
        {warning && <Notice text={warning} />}
        {result?.earlier && (
          <Notice
            text={`Entered before in this session: first at #${result.earlier.no} (total ${result.earlier.times} times now).`}
          />
        )}
        {result && <ResultPanel result={result} />}
      </div>

      {history.length > 0 && (
        <section className="mt-12">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-semibold">Session history</h2>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => downloadHistory(history)}>
                Download CSV
              </Button>
              <Button variant="outline" size="sm" onClick={() => setHistory([])}>
                Clear history
              </Button>
            </div>
          </div>
          <div className="mt-4 rounded-lg border bg-card">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>#</TableHead>
                  <TableHead>Input Link</TableHead>
                  <TableHead>Contact</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Found In</TableHead>
                  <TableHead>Repeated Input</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.map((h) => (
                  <TableRow key={h.no}>
                    <TableCell className="tabular-nums">{h.no}</TableCell>
                    <TableCell className="min-w-48 break-all">{h.link}</TableCell>
                    <TableCell className="min-w-32 break-all">{h.contact}</TableCell>
                    <TableCell
                      className={cn(
                        "whitespace-nowrap font-semibold",
                        h.result === "DUPLICATE" ? "text-destructive" : "text-success",
                      )}
                    >
                      {h.result}
                    </TableCell>
                    <TableCell className="min-w-56">{h.foundIn}</TableCell>
                    <TableCell>{h.repeated ? "YES" : ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </section>
      )}
    </main>
  );
}

function Notice({ text }: { text: string }) {
  return (
    <p className="flex items-start gap-3 rounded-lg bg-warning px-4 py-3 text-warning-foreground">
      <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />
      <span>{text}</span>
    </p>
  );
}

function ResultPanel({ result }: { result: Result }) {
  const duplicate = result.matches.length > 0;
  const Icon = duplicate ? CircleX : CircleCheck;

  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div
        className={cn(
          "flex items-start gap-3 px-4 py-4 sm:px-6",
          duplicate
            ? "bg-destructive text-destructive-foreground"
            : "bg-success text-success-foreground",
        )}
      >
        <Icon className="mt-0.5 size-6 shrink-0" aria-hidden />
        <div className="min-w-0">
          <p className="text-lg font-semibold">
            {duplicate
              ? "DUPLICATE: this creator is already in the database."
              : "NOT DUPLICATE: this creator is not in the database."}
          </p>
          <p className="break-all text-sm">{result.input}</p>
        </div>
      </div>
      {duplicate && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="sm:pl-6">Sheet</TableHead>
              <TableHead>SL</TableHead>
              <TableHead>Row</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Handle</TableHead>
              <TableHead>Match Type</TableHead>
              <TableHead>Matched On</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {result.matches.map((m) => (
              <TableRow key={`${m.sheet}-${m.row}`}>
                <TableCell className="whitespace-nowrap sm:pl-6">{m.sheet}</TableCell>
                <TableCell className="tabular-nums">{m.serial}</TableCell>
                <TableCell className="tabular-nums">{m.row}</TableCell>
                <TableCell className="min-w-32">{m.name}</TableCell>
                <TableCell className="min-w-32 break-words">{m.handle}</TableCell>
                <TableCell className="whitespace-nowrap">{m.matchType}</TableCell>
                <TableCell className="min-w-48 break-words">{m.matchedOn}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
