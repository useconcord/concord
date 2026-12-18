import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { REQUEST_TIMEOUT_MS, UPLOAD_TIMEOUT_MS, ApiError, api } from "./api";

const TIMEOUT_MESSAGE = "The Concord server did not answer in time. Try again.";
const CANCELLED_MESSAGE = "The request was cancelled.";
const UNREACHABLE_MESSAGE = "The Concord server is not reachable. Check your connection and try again.";

/** A fetch that never answers on its own, and rejects the way the real one does when its signal aborts. */
function hangingFetch() {
  return vi.fn((_url: string, init?: RequestInit) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("The operation was aborted.", "AbortError")),
      );
    });
  });
}

/** Settles a promise into a value so a rejection can be inspected without an unhandled-rejection warning. */
async function settle<T>(promise: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("api time limit", () => {
  it("fails a request that hangs with a timeout message once the limit passes", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const result = settle(api("/overview"));

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    const outcome = await result;
    expect(outcome.ok).toBe(false);
    expect(outcome).toMatchObject({ error: expect.any(ApiError) });
    expect((outcome as { error: ApiError }).error.message).toBe(TIMEOUT_MESSAGE);
    expect((outcome as { error: ApiError }).error.status).toBe(0);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("does not repeat a GET that timed out", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const result = settle(api("/overview"));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    await result;
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("gives a register, journal or instructions upload five minutes", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const result = settle(api("/assets/ASSET/registers", { body: { csv: "x", asOf: "2026-01-01" } }));

    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(UPLOAD_TIMEOUT_MS - REQUEST_TIMEOUT_MS);

    const outcome = await result;
    expect((outcome as { error: ApiError }).error.message).toBe(TIMEOUT_MESSAGE);
  });

  it("keeps the short limit for the preview of an upload and for other writes", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const preview = settle(api("/assets/ASSET/registers/preview", { body: { csv: "x" } }));
    const notes = settle(api("/assets/ASSET/notes", { method: "PUT", body: { note: "n" } }));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect((await preview).ok).toBe(false);
    expect((await notes).ok).toBe(false);
  });

  it("takes a limit from the caller", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const result = settle(api("/lookup", { timeoutMs: 2_000 }));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(((await result) as { error: ApiError }).error.message).toBe(TIMEOUT_MESSAGE);
  });

  it("also covers a response whose body never finishes", async () => {
    let signal: AbortSignal | null | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        signal = init?.signal;
        return {
          ok: true,
          status: 200,
          json: () =>
            new Promise((_resolve, reject) => {
              signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
            }),
        } as unknown as Response;
      }),
    );
    const result = settle(api("/overview"));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(((await result) as { error: ApiError }).error.message).toBe(TIMEOUT_MESSAGE);
  });

  it("clears its timer when the call finishes, so nothing is left running", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ready: true })));
    await expect(api("/ready")).resolves.toEqual({ ready: true });
    expect(vi.getTimerCount()).toBe(0);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "No" }, { status: 400 })));
    await expect(api("/ready")).rejects.toMatchObject({ status: 400 });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("api cancellation", () => {
  it("cancels the request when the caller's signal aborts, with a message of its own", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    const caller = new AbortController();
    const result = settle(api("/overview", { signal: caller.signal }));

    caller.abort();
    const outcome = await result;
    expect((outcome as { error: ApiError }).error.message).toBe(CANCELLED_MESSAGE);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not send a request at all when the signal is already aborted", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.signal?.aborted) throw new DOMException("aborted", "AbortError");
      return Response.json({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const caller = new AbortController();
    caller.abort();

    const outcome = await settle(api("/overview", { signal: caller.signal }));
    expect((outcome as { error: ApiError }).error.message).toBe(CANCELLED_MESSAGE);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("stops listening to the caller's signal once the call is done", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ok: true })));
    const caller = new AbortController();
    const remove = vi.spyOn(caller.signal, "removeEventListener");
    await api("/overview", { signal: caller.signal });
    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  });
});

describe("api retries", () => {
  it("repeats a GET once when the request never got through, and returns the second answer", async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(Response.json({ ok: 1 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api<{ ok: number }>("/overview")).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives up after the one repeat and says the server is not reachable", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api("/overview")).rejects.toEqual(new ApiError(UNREACHABLE_MESSAGE, 0));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["POST", { body: { a: 1 } }],
    ["POST", { method: "POST" }],
    ["PUT", { method: "PUT", body: { a: 1 } }],
    ["PATCH", { method: "PATCH", body: { a: 1 } }],
    ["DELETE", { method: "DELETE" }],
  ])("never repeats a %s after a network error", async (_name, init) => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api("/assets/ASSET", init)).rejects.toMatchObject({ message: UNREACHABLE_MESSAGE, status: 0 });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not repeat a GET that the server answered with an error", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ error: "Down for maintenance" }, { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api("/overview")).rejects.toEqual(new ApiError("Down for maintenance", 503));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("does not repeat a GET the caller cancelled", async () => {
    const caller = new AbortController();
    const fetchMock = vi.fn().mockImplementation(async () => {
      caller.abort();
      throw new TypeError("Failed to fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const outcome = await settle(api("/overview", { signal: caller.signal }));
    expect((outcome as { error: ApiError }).error.message).toBe(CANCELLED_MESSAGE);
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
