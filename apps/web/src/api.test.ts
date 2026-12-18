import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, UNAUTHORIZED, api, showOrg } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("api successful response parsing", () => {
  it("surfaces a useful ApiError rather than raw SyntaxError for HTML 200", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response("<html>Login required</html>", { status: 200, headers: { "content-type": "text/html" } }),
        ),
    );
    await expect(api("/account")).rejects.toMatchObject({
      name: "Error",
      status: 200,
      message: "The server sent an unexpected response.",
    });
  });

  it("permits empty successful 204 responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(api<void>("/session", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("continues to parse normal JSON responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ready: true })));
    await expect(api<{ ready: boolean }>("/ready")).resolves.toEqual({ ready: true });
  });

  it("does not change failed HTTP status handling", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: "Access forbidden" }, { status: 403 })));
    await expect(api("/protected")).rejects.toEqual(new ApiError("Access forbidden", 403));
  });
});

describe("offline API failures", () => {
  it("converts fetch network errors into a friendly status-0 ApiError without expiring the session", async () => {
    expect.assertions(6);

    const fetchMock = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    const unauthorized = vi.fn();
    window.addEventListener(UNAUTHORIZED, unauthorized);

    try {
      await api("/register");
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toBeInstanceOf(Error);
      expect((err as ApiError).status).toBe(0);
      expect((err as Error).message).toBe("The Concord server is not reachable. Check your connection and try again.");
    } finally {
      window.removeEventListener(UNAUTHORIZED, unauthorized);
    }

    expect(unauthorized).not.toHaveBeenCalled();
    // A GET that never got through is tried once more; see api.timeout.test.ts.
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("api request headers and init", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockImplementation(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
  });

  it("sends no x-concord-org before showOrg is called", async () => {
    showOrg(undefined);
    await api("/overview");
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.headers).not.toHaveProperty("x-concord-org");
  });

  it("sends x-concord-org after showOrg with a value", async () => {
    showOrg("abc");
    await api("/overview");
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.headers).toHaveProperty("x-concord-org", "abc");
  });

  it("removes x-concord-org after showOrg(undefined)", async () => {
    showOrg("abc");
    showOrg(undefined);
    await api("/overview");
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.headers).not.toHaveProperty("x-concord-org");
  });

  it("GET without body has no content-type header", async () => {
    await api("/overview");
    const init = fetchMock.mock.calls[0]?.[1];
    const headers = init?.headers as Record<string, string>;
    expect(headers).not.toHaveProperty("content-type");
  });

  it("POST with body sets content-type to application/json", async () => {
    await api("/assets", { body: { code: "FUND" } });
    const init = fetchMock.mock.calls[0]?.[1];
    const headers = init?.headers as Record<string, string>;
    expect(headers["content-type"]).toBe("application/json");
  });

  it("defaults to POST when body is present, GET otherwise", async () => {
    await api("/overview");
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe("GET");

    await api("/assets", { body: { code: "FUND" } });
    expect(fetchMock.mock.calls[1]?.[1]?.method).toBe("POST");
  });

  it("always sends credentials: same-origin", async () => {
    await api("/overview");
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe("same-origin");

    await api("/assets", { body: {} });
    expect(fetchMock.mock.calls[1]?.[1]?.credentials).toBe("same-origin");
  });
});
