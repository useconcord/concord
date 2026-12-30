import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TABS, parseRoute, useRoute, type Route } from "./route";

/** The parts of a route a screen reads, with the query as a plain object so it can be compared exactly. */
function shape(route: Route) {
  return {
    page: route.page,
    assetId: route.assetId,
    tab: route.tab,
    token: route.token,
    pack: route.pack,
    query: Object.fromEntries(route.query),
  };
}

describe("parseRoute", () => {
  it.each([
    ["an empty hash", "", { page: "home", tab: "reconciliation", query: {} }],
    ["the root", "#/", { page: "home", tab: "reconciliation", query: {} }],
    ["an asset with no tab", "#/a/ID", { page: "asset", assetId: "ID", tab: "reconciliation", query: {} }],
    ["an asset on a tab", "#/a/ID/export", { page: "asset", assetId: "ID", tab: "export", query: {} }],
    [
      "an asset on an unknown tab",
      "#/a/ID/unknown",
      { page: "asset", assetId: "ID", tab: "reconciliation", query: {} },
    ],
    ["an invitation", "#/invite/TOKEN", { page: "invite", token: "TOKEN", tab: "reconciliation", query: {} }],
    ["a password reset", "#/reset/TOKEN", { page: "reset", token: "TOKEN", tab: "reconciliation", query: {} }],
    [
      "settings with a query",
      "#/settings?linked=google",
      { page: "settings", tab: "reconciliation", query: { linked: "google" } },
    ],
    [
      "sign-in with an error",
      "#/signin?error=google_failed",
      { page: "signin", tab: "reconciliation", query: { error: "google_failed" } },
    ],
    ["the proof page", "#/proof", { page: "proof", tab: "reconciliation", query: {} }],
    [
      "a proof link",
      "#/proof/ID/ABCD?tx=ef",
      { page: "proof", assetId: "ID", pack: "abcd", tab: "reconciliation", query: { tx: "ef" } },
    ],
    ["an asset address with no id", "#/a/", { page: "home", tab: "reconciliation", query: {} }],
    [
      "a hash with two question marks",
      "#/settings?error=one?two=2",
      { page: "settings", tab: "reconciliation", query: { error: "one" } },
    ],
  ])("reads %s", (_name, hash, expected) => {
    expect(shape(parseRoute(hash))).toEqual(expected);
  });

  it.each(TABS.map(([key]) => key))("opens the %s tab of an asset", (key) => {
    expect(shape(parseRoute(`#/a/ID/${key}`))).toEqual({ page: "asset", assetId: "ID", tab: key, query: {} });
  });

  it("reads the sign-up page", () => {
    expect(shape(parseRoute("#/signup"))).toEqual({ page: "signup", tab: "reconciliation", query: {} });
  });

  it("keeps the query of an asset address", () => {
    expect(shape(parseRoute("#/a/ID/holdings?x=1&y=two"))).toEqual({
      page: "asset",
      assetId: "ID",
      tab: "holdings",
      query: { x: "1", y: "two" },
    });
  });

  it("decodes the query but leaves the path as it is", () => {
    expect(shape(parseRoute("#/a/C%41B/events?note=a%20b"))).toMatchObject({
      assetId: "C%41B",
      query: { note: "a b" },
    });
  });

  it("ignores segments after the tab", () => {
    expect(shape(parseRoute("#/a/ID/events/extra"))).toMatchObject({ page: "asset", assetId: "ID", tab: "events" });
  });

  it("sends an invite or reset link without a token home", () => {
    expect(parseRoute("#/invite/").page).toBe("home");
    expect(parseRoute("#/invite").page).toBe("home");
    expect(parseRoute("#/reset/").page).toBe("home");
  });

  it("sends an unknown address, or one with no leading slash, home", () => {
    expect(parseRoute("#/nowhere").page).toBe("home");
    expect(parseRoute("#settings").page).toBe("home");
    expect(parseRoute("settings").page).toBe("home");
  });

  it("takes the hash with or without its leading #", () => {
    expect(shape(parseRoute("/a/ID/export"))).toEqual(shape(parseRoute("#/a/ID/export")));
  });

  it("answers with a new query object each time, so one route cannot change another", () => {
    const first = parseRoute("#/settings?x=1");
    first.query.set("x", "changed");
    expect(parseRoute("#/settings?x=1").query.get("x")).toBe("1");
  });
});

describe("useRoute", () => {
  it("starts from the current hash", () => {
    window.location.hash = "#/a/ID/controls";
    const { result } = renderHook(() => useRoute());
    expect(shape(result.current)).toEqual({ page: "asset", assetId: "ID", tab: "controls", query: {} });
  });

  it("follows the hash as it changes", async () => {
    const { result } = renderHook(() => useRoute());
    expect(result.current.page).toBe("home");

    act(() => {
      window.location.hash = "#/a/ID/events";
    });
    await waitFor(() =>
      expect(shape(result.current)).toEqual({ page: "asset", assetId: "ID", tab: "events", query: {} }),
    );

    act(() => {
      window.location.hash = "#/settings?linked=google";
    });
    await waitFor(() => expect(shape(result.current)).toMatchObject({ page: "settings", query: { linked: "google" } }));

    act(() => {
      window.location.hash = "";
    });
    await waitFor(() => expect(result.current.page).toBe("home"));
  });

  it("stops listening when it is unmounted", () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    const { unmount } = renderHook(() => useRoute());
    const added = add.mock.calls.filter(([type]) => type === "hashchange");
    expect(added).toHaveLength(1);

    unmount();
    expect(remove.mock.calls.filter(([type]) => type === "hashchange")).toHaveLength(1);
    expect(remove.mock.calls.find(([type]) => type === "hashchange")?.[1]).toBe(added[0]?.[1]);
    vi.restoreAllMocks();
  });
});
