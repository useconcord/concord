import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ApiError, UNAUTHORIZED, api } from "./api";

/** Counts how many times the session-expiry event reached the window. */
let expired: Mock<(event: Event) => void>;

beforeEach(() => {
  expired = vi.fn<(event: Event) => void>();
  window.addEventListener(UNAUTHORIZED, expired);
});

afterEach(() => {
  window.removeEventListener(UNAUTHORIZED, expired);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Answers every call with a fresh response, since a body can be read only once. */
function answer(status: number, body: string, contentType = "application/json") {
  const fetchMock = vi.fn(async () => new Response(body, { status, headers: { "content-type": contentType } }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Runs the call and returns what it threw, failing the test if it did not throw. */
async function failure(call: Promise<unknown>): Promise<ApiError> {
  try {
    await call;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error("expected the call to throw");
}

describe("api: a 401 on a protected route", () => {
  it("raises the session-expiry event once and throws the server's message with its status", async () => {
    answer(401, JSON.stringify({ error: "Sign in to continue." }));

    const error = await failure(api("/overview"));

    expect(error.message).toBe("Sign in to continue.");
    expect(error.status).toBe(401);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it("raises it once per call, not once per listener tick", async () => {
    answer(401, JSON.stringify({ error: "Sign in to continue." }));

    await failure(api("/overview"));
    await failure(api("/assets/ABC/holdings"));

    expect(expired).toHaveBeenCalledTimes(2);
  });

  it("falls back to the status when the body names no error", async () => {
    answer(401, "<html>Unauthorized</html>", "text/html");

    const error = await failure(api("/overview"));

    expect(error.message).toBe("Request failed (401)");
    expect(error.status).toBe(401);
    expect(expired).toHaveBeenCalledTimes(1);
  });

  it.each(["/auth/session", "/auth/me"])("counts a 401 from %s as an expired session", async (path) => {
    answer(401, JSON.stringify({ error: "Sign in to continue." }));

    await failure(api(path));

    expect(expired).toHaveBeenCalledTimes(1);
  });

  it.each(["/auth/signin", "/auth/signup", "/auth/reset", "/auth/invites/accept"])(
    "does not count a 401 from %s, which is a wrong credential and not an expired session",
    async (path) => {
      answer(401, JSON.stringify({ error: "Wrong email or password." }));

      const error = await failure(api(path, { body: {} }));

      expect(error.message).toBe("Wrong email or password.");
      expect(error.status).toBe(401);
      expect(expired).not.toHaveBeenCalled();
    },
  );
});

describe("api: other statuses leave the session alone", () => {
  it.each([
    [400, "That amount is not valid."],
    [403, "Only an owner can do that."],
    [404, "No such asset."],
    [409, "That register was already imported."],
    [422, "Row 3 is not a number."],
    [429, "Too many attempts. Try again in 30 seconds."],
    [500, "Something went wrong on our side."],
    [503, "The ledger service is not answering."],
  ])("a %i keeps the server's message, carries its status and raises no event", async (status, message) => {
    answer(status, JSON.stringify({ error: message }));

    const error = await failure(api("/assets/ABC"));

    expect(error.message).toBe(message);
    expect(error.status).toBe(status);
    expect(expired).not.toHaveBeenCalled();
  });

  it("falls back to Request failed (502) when a gateway answers with an HTML page", async () => {
    answer(502, "<html><body>Bad Gateway</body></html>", "text/html");

    const error = await failure(api("/overview"));

    expect(error.message).toBe("Request failed (502)");
    expect(error.status).toBe(502);
    expect(expired).not.toHaveBeenCalled();
  });

  it("falls back to the status when the body is JSON but names no error", async () => {
    answer(500, JSON.stringify({ message: "not the field we read" }));

    const error = await failure(api("/overview"));

    expect(error.message).toBe("Request failed (500)");
    expect(error.status).toBe(500);
  });

  it("falls back to the status when the body is empty", async () => {
    answer(404, "");

    const error = await failure(api("/assets/ABC"));

    expect(error.message).toBe("Request failed (404)");
    expect(error.status).toBe(404);
  });

  it("treats a success as no event at all", async () => {
    answer(200, JSON.stringify({ ready: true }));

    await expect(api("/ready")).resolves.toEqual({ ready: true });

    expect(expired).not.toHaveBeenCalled();
  });
});
