export interface HistoryEntry {
  key: string;
  no: number;
  link: string;
  contact: string;
  result: "DUPLICATE" | "NOT DUPLICATE";
  foundIn: string;
  repeated: boolean;
}

function csvCell(value: string | number): string {
  const text = String(value);
  // Spreadsheet programs run cells starting with = or @ as formulas; "+880..." stays a phone number.
  const safe = /^[=@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function historyToCsv(history: HistoryEntry[]): string {
  const rows = [
    ["#", "Input Link", "Contact", "Result", "Found In", "Repeated Input"],
    ...history.map((h) => [h.no, h.link, h.contact, h.result, h.foundIn, h.repeated ? "YES" : ""]),
  ];
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

export function downloadHistory(history: HistoryEntry[]) {
  // The leading BOM makes Excel read Bangla and accented names correctly.
  const blob = new Blob(["\ufeff", historyToCsv(history)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "history.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
