import { parentPort, workerData } from "node:worker_threads";
import { parse } from "csv-parse/sync";
import { readSheet } from "read-excel-file/node";

/** Runs in its own thread with a memory limit, so a hostile file cannot stall or crash the API. */
const { file, limits } = workerData as {
  file: Uint8Array;
  limits: { rows: number; columns: number; cell: number };
};
const bytes = Buffer.from(file.buffer, file.byteOffset, file.byteLength);

function decode(): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // Older Excel versions save CSV in the Windows encoding.
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Whichever separator splits the header row most. Text inside quotes does not count. */
function separatorOf(csv: string): string {
  const header = csv.trimStart().split(/\r|\n/, 1)[0]!.replace(/"[^"]*"/g, "");
  const uses = (separator: string) => header.split(separator).length;
  return [",", ";", "\t", "|"].reduce((best, next) => (uses(next) > uses(best) ? next : best));
}

async function read(): Promise<unknown[][]> {
  if (bytes.toString("latin1", 0, 2) === "PK") return readSheet(bytes, { parseNumber: (text) => text });
  const csv = decode();
  return parse(csv, {
    bom: true,
    delimiter: separatorOf(csv),
    relax_column_count: true,
    relax_quotes: true,
    max_record_size: 200_000,
    to: limits.rows + 2,
  });
}

const text = (cell: unknown) => {
  if (cell === null || cell === undefined) return "";
  const value = cell instanceof Date ? cell.toISOString().slice(0, 10) : String(cell);
  // PostgreSQL cannot store the null character.
  return value.replaceAll("\u0000", "").trim().slice(0, limits.cell);
};

const rows = (await read()).map((row) => row.slice(0, limits.columns).map(text));
parentPort!.postMessage(rows);
