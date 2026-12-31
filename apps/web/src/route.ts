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
  page: "home" | "asset" | "settings" | "signin" | "signup" | "invite" | "reset" | "proof";
  assetId?: string;
  tab: TabKey;
  token?: string;
  /** On a proof page, the audit pack digest the link names. */
  pack?: string;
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
  if (scope === "proof") {
    return { ...base, page: "proof", ...(first && second ? { assetId: first, pack: second.toLowerCase() } : {}) };
  }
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

/**
 * The query of the current address, and a way to change it. What a view has selected lives here, so
 * the address can be copied into a ticket and reopened.
 *
 * A change replaces the history entry instead of adding one: Back leaves the view rather than
 * stepping through every selection made in it. An empty or undefined value removes its key.
 */
export function useRouteQuery(): [URLSearchParams, (changes: Record<string, string | undefined>) => void] {
  const { page, assetId, tab, query } = useRoute();
  const change = (changes: Record<string, string | undefined>) => {
    const now = parseRoute(location.hash);
    // A slow request can finish after the person has moved on; it must not write to another page's address.
    if (now.page !== page || now.assetId !== assetId || now.tab !== tab) return;
    for (const [key, value] of Object.entries(changes)) {
      if (value) now.query.set(key, value);
      else now.query.delete(key);
    }
    const path = location.hash.replace(/^#/, "").split("?")[0] || "/";
    // A colon is legal in a fragment, and break keys read better with it left alone.
    const search = now.query.toString().replace(/%3A/g, ":");
    const next = `#${path}${search ? `?${search}` : ""}`;
    if (next === location.hash) return;
    history.replaceState(history.state, "", next);
    // replaceState is silent, so tell everything that reads the route.
    dispatchEvent(new HashChangeEvent("hashchange"));
  };
  return [query, change];
}
