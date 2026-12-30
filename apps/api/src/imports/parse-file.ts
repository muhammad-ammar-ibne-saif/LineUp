import { HttpStatus } from "@nestjs/common";
import { Worker } from "node:worker_threads";
import { IMPORT_LIMITS } from "@callcenter/contracts";
import { AppError } from "../common/errors.js";

const MAX_UNPACKED = 80 * 1024 * 1024;
const unreadable = (message: string) => new AppError(HttpStatus.UNPROCESSABLE_ENTITY, "unreadable_file", message);

export interface ParsedFile {
  columns: string[];
  /** Data rows with their number in the original file. */
  rows: { row: number; cells: string[] }[];
}

/** Every row of a spreadsheet as text, once the file has proved safe to open. */
export async function readTable(file: Buffer): Promise<string[][]> {
  if (file.length === 0) throw unreadable("This file is empty");
  if (file.readUInt32BE(0) === 0xd0cf11e0) throw unreadable("This is an old .xls file. Save it as .xlsx or .csv first");
  const isWorkbook = file.toString("latin1", 0, 2) === "PK";
  if (isWorkbook && unpackedSize(file) > MAX_UNPACKED) throw unreadable("This workbook is too large when opened");
  if (!isWorkbook && file.subarray(0, 4096).includes(0) && !(file[0] === 0xff && file[1] === 0xfe)) {
    throw unreadable("Upload an Excel (.xlsx) or CSV file");
  }

  return parseInWorker(file);
}

export async function parseFile(file: Buffer): Promise<ParsedFile> {
  const table = await readTable(file);
  const headerAt = table.findIndex((cells) => cells.some(Boolean));
  const header = table[headerAt];
  if (!header) throw unreadable("This file has no rows");
  const rows = table
    .slice(headerAt + 1)
    .map((cells, index) => ({ row: headerAt + index + 2, cells }))
    .filter(({ cells }) => cells.some(Boolean));
  if (rows.length === 0) throw unreadable("This file has a header but no leads under it");
  if (rows.length > IMPORT_LIMITS.rows) {
    throw unreadable(`Import at most ${IMPORT_LIMITS.rows.toLocaleString("en")} rows at a time. Split the file`);
  }
  return { columns: header.map((name, index) => name || `Column ${index + 1}`), rows };
}

function parseInWorker(file: Buffer): Promise<string[][]> {
  // Tests run the TypeScript source; the built API runs JavaScript.
  const extension = import.meta.url.endsWith(".ts") ? "ts" : "js";
  const worker = new Worker(new URL(`./parse-worker.${extension}`, import.meta.url), {
    workerData: { file, limits: { ...IMPORT_LIMITS, cell: 1000 } },
    resourceLimits: { maxOldGenerationSizeMb: 256 },
    env: {},
  });
  return new Promise<string[][]>((resolve, reject) => {
    const fail = () => reject(unreadable("This file could not be read. Check that it opens in Excel, then try again"));
    const timer = setTimeout(fail, 20_000);
    worker.once("message", (rows: string[][]) => resolve(rows));
    worker.once("error", fail);
    worker.once("exit", () => {
      clearTimeout(timer);
      fail();
    });
  }).finally(() => void worker.terminate());
}

/** Adds up the sizes a zip file declares, to refuse a small file that would unpack into gigabytes. */
function unpackedSize(file: Buffer): number {
  let total = 0;
  for (let at = file.indexOf("PK\x01\x02", 0, "latin1"); at !== -1 && at + 46 <= file.length; ) {
    total += file.readUInt32LE(at + 24);
    at = file.indexOf("PK\x01\x02", at + 46, "latin1");
  }
  return total;
}
