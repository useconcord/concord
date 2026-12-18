import { describe, expect, it } from "vitest";
import { MAX_CSV_BYTES, formatFileSize, readFile } from "./ui";

describe("readFile", () => {
  it("rejects when no file is chosen", async () => {
    await expect(readFile(undefined)).rejects.toThrow("Choose a CSV file first");
  });

  it("rejects an 11 MB file immediately with a clear size message", async () => {
    const big = new File([new Uint8Array(11 * 1024 * 1024)], "huge.csv", { type: "text/csv" });
    expect(big.size).toBeGreaterThan(MAX_CSV_BYTES);
    await expect(readFile(big)).rejects.toThrow(/exceeds the 10 MB upload limit/);
  });

  it("flags an .xlsx file renamed to .csv via ZIP magic bytes", async () => {
    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    const fakeCsv = new File([zipBytes], "export.csv", { type: "text/csv" });
    await expect(readFile(fakeCsv)).rejects.toThrow(/Excel workbook or ZIP archive/);
  });

  it("reads a valid plain-text CSV file", async () => {
    const csv = new File(["holder_id,units\nH1,100\n"], "register.csv", { type: "text/csv" });
    expect(await readFile(csv)).toBe("holder_id,units\nH1,100\n");
  });

  it("formats file sizes cleanly", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(11 * 1024 * 1024)).toBe("11.0 MB");
  });
});
