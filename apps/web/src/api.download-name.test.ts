import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { download } from "./api";

/**
 * What download() names the file and what it hands the browser. The blob URL's lifetime is in
 * api.download.test.ts; this is the filename (from Content-Disposition, or the caller's fallback),
 * the bytes, and the request.
 */

type UrlStatics = { createObjectURL?: unknown; revokeObjectURL?: unknown };
const url = URL as unknown as UrlStatics;
const original = { create: url.createObjectURL, revoke: url.revokeObjectURL };

let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;
let click: ReturnType<typeof vi.spyOn>;
let clicked: Array<{ download: string; href: string; attached: boolean }>;

beforeEach(() => {
  vi.useFakeTimers();
  createObjectURL = vi.fn(() => "blob:concord-test");
  revokeObjectURL = vi.fn();
  url.createObjectURL = createObjectURL;
  url.revokeObjectURL = revokeObjectURL;
  clicked = [];
  click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicked.push({ download: this.download, href: this.href, attached: document.body.contains(this) });
  });
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  click.mockRestore();
  url.createObjectURL = original.create;
  url.revokeObjectURL = original.revoke;
  vi.unstubAllGlobals();
});

function respond(body: string, headers: Record<string, string> = {}, status = 200) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status, headers }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("download(): the file's name", () => {
  it("uses the filename in Content-Disposition", async () => {
    respond("{}", { "content-disposition": 'attachment; filename="concord-FUND-audit-2026-10-06.json"' });
    await download("/assets/a1/export?section=pack", "fallback.json");
    expect(clicked).toEqual([{ download: "concord-FUND-audit-2026-10-06.json", href: "blob:concord-test", attached: true }]);
  });

  it("falls back to the supplied name when the header is absent", async () => {
    respond("{}");
    await download("/assets/a1/export", "concord-FUND-audit.json");
    expect(clicked[0]?.download).toBe("concord-FUND-audit.json");
  });

  it("keeps spaces and dots in a quoted name", async () => {
    respond("x", { "content-disposition": 'attachment; filename="FUND A audit v1.2.csv"' });
    await download("/x", "fallback.csv");
    expect(clicked[0]?.download).toBe("FUND A audit v1.2.csv");
  });

  it("finds the filename wherever it sits among the header's parameters", async () => {
    respond("x", { "content-disposition": 'attachment; size=12; filename="late.csv"; creation-date="x"' });
    await download("/x", "fallback.csv");
    expect(clicked[0]?.download).toBe("late.csv");
  });

  it("falls back when the filename is not quoted, or is given only in the RFC 5987 form", async () => {
    respond("x", { "content-disposition": "attachment; filename=plain.csv" });
    await download("/x", "fallback.csv");
    respond("x", { "content-disposition": "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.csv" });
    await download("/x", "fallback.csv");
    expect(clicked.map((c) => c.download)).toEqual(["fallback.csv", "fallback.csv"]);
  });

  it("falls back when the header names an empty file", async () => {
    respond("x", { "content-disposition": 'attachment; filename=""' });
    await download("/x", "fallback.csv");
    expect(clicked[0]?.download).toBe("fallback.csv");
  });
});

describe("download(): the request and the bytes", () => {
  it("asks for the path under /api, with the session cookie and no content type", async () => {
    const fetchMock = respond("{}");
    await download("/assets/a1/export?section=pack", "f.json");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [target, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(target).toBe("/api/assets/a1/export?section=pack");
    expect(init.credentials).toBe("same-origin");
    expect(new Headers(init.headers).has("content-type")).toBe(false);
    expect(init.method ?? "GET").toBe("GET");
  });

  it("hands the browser the response bytes as one blob, and clicks once", async () => {
    respond('{"pack":true}', { "content-type": "application/json" });
    await download("/x", "f.json");
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    expect(blob).toBeInstanceOf(Blob);
    // jsdom's Blob cannot be read back, so check its size and type: the whole body, as sent.
    expect(blob.size).toBe('{"pack":true}'.length);
    expect(blob.type).toBe("application/json");
    expect(clicked).toHaveLength(1);
  });

  it("leaves nothing attached to the page afterwards", async () => {
    respond("x");
    await download("/x", "f.csv");
    expect(document.body.querySelectorAll("a[download]")).toHaveLength(0);
  });
});

describe("download(): when the server refuses", () => {
  it("throws the server's message and makes no URL and no click", async () => {
    respond(JSON.stringify({ error: "Nothing to export yet." }), { "content-type": "application/json" }, 409);
    await expect(download("/x", "f.csv")).rejects.toMatchObject({ message: "Nothing to export yet.", status: 409 });
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(clicked).toHaveLength(0);
  });

  it("says 'Download failed' with the status when the body has no reason", async () => {
    respond("<html>bad gateway</html>", {}, 502);
    await expect(download("/x", "f.csv")).rejects.toMatchObject({ message: "Download failed (502)", status: 502 });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it("ignores a Content-Disposition header on an error response", async () => {
    respond("{}", { "content-disposition": 'attachment; filename="x.csv"' }, 500);
    await expect(download("/x", "f.csv")).rejects.toThrow();
    expect(clicked).toHaveLength(0);
  });
});
