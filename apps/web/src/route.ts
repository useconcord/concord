import { useEffect, useState } from "react";

export const TABS = [
  ["reconciliation", "Reconciliation"],
  ["holdings", "Holdings"],
  ["actions", "Corporate actions"],
  ["controls", "Controls"],
  ["events", "Events"],
  ["export", "Audit export"],
] as const;
export type TabKey = (typeof TABS)[number][0];

export interface Route {
  page: "home" | "asset" | "settings" | "signin" | "signup" | "invite" | "reset";
  assetId?: string;
  tab: TabKey;
  token?: string;
  query: URLSearchParams;
}

/**
 * Reads a location hash such as `#/a/ID/holdings?x=1` into a route. It touches nothing but its argument.
 * An unknown address is home, an unknown tab is Reconciliation, and invite and reset links need a token.
 * Only the text between the first `?` and the next one is the query; anything after a second `?` is dropped.
 */
export function parseRoute(hash: string): Route {
  const [path = "", search = ""] = hash.replace(/^#/, "").split("?");
  const [, scope, first, second] = path.split("/");
  const base = { tab: "reconciliation" as TabKey, query: new URLSearchParams(search) };
  if (scope === "a" && first) {
    const known = TABS.some(([key]) => key === second);
    return { ...base, page: "asset", assetId: first, tab: known ? (second as TabKey) : "reconciliation" };
  }
  if ((scope === "invite" || scope === "reset") && first) return { ...base, page: scope, token: first };
  if (scope === "settings" || scope === "signin" || scope === "signup") return { ...base, page: scope };
  return { ...base, page: "home" };
}

/** The current route, kept up to date as the hash changes. */
export function useRoute(): Route {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return parseRoute(hash);
}
