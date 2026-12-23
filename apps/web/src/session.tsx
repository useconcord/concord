import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { UNAUTHORIZED, api, showOrg, type AuthConfig, type Me, type Network } from "./api";
import { clearDrafts, openDrafts } from "./drafts";

interface Session {
  config: AuthConfig;
  /** Null when nobody is signed in. */
  me: Me | null;
  /** Take the signed-in state the server just returned, or ask it again. */
  adopt: (me?: Me | null) => Promise<void>;
  signOut: () => Promise<void>;
  network: Network;
  setNetwork: (network: Network) => void;
}

const SessionContext = createContext<Session | null>(null);
const NETWORK_KEY = "concord.network";

/**
 * What one tab tells the others, which share its session cookie. It says only that something
 * happened: a tab that needs to know who is signed in, or where, asks the server.
 */
const CHANNEL = "concord-session";
type SessionNews = "signout" | "switch-org";

/** Missing in some browsers, and refused in some private windows. Tabs are then on their own. */
function openChannel(): BroadcastChannel | undefined {
  try {
    return typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel(CHANNEL);
  } catch {
    return undefined;
  }
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}

/** The signed-in user. Only for screens that render behind the sign-in check. */
export function useMe(): Me {
  const { me } = useSession();
  if (!me) throw new Error("no session");
  return me;
}

function storedNetwork(): Network | undefined {
  try {
    const value = localStorage.getItem(NETWORK_KEY);
    return value === "mainnet" || value === "testnet" ? value : undefined;
  } catch {
    return undefined;
  }
}

export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: (error?: string) => ReactNode }) {
  const [config, setConfig] = useState<AuthConfig>();
  const [me, setMe] = useState<Me | null>();
  const [error, setError] = useState<string>();
  const [network, pick] = useState<Network | undefined>(storedNetwork);

  /** What this tab shows now, for code that runs outside a render. Undefined until the session is known. */
  const shown = useRef<Me | null>(undefined);
  /** Counts changes, so an answer that was overtaken while it travelled is dropped. */
  const turn = useRef(0);
  const channel = useRef<BroadcastChannel>(undefined);

  /** Changes this tab only. Everything that reacts to another tab uses this, so news is never sent back. */
  const show = useCallback((next: Me | null) => {
    turn.current++;
    shown.current = next;
    showOrg(next?.org.id);
    if (next) openDrafts(next.user.id, next.org.id);
    setMe(next);
  }, []);

  const refresh = useCallback(async () => {
    const mine = ++turn.current;
    const fresh = (await api<{ me: Me | null }>("/auth/session")).me;
    // Without this, an answer from just before a sign-out would sign the tab back in.
    if (mine === turn.current) show(fresh);
  }, [show]);

  const adopt = useCallback(
    async (next?: Me | null) => {
      const before = shown.current;
      if (next === undefined) await refresh();
      else {
        // Null here is a sign-out or a deletion. An expired session never comes this way, so its drafts stay.
        if (!next) clearDrafts();
        show(next);
      }
      const now = shown.current;
      if (before && !now) channel.current?.postMessage("signout" satisfies SessionNews);
      else if (before && now && before.org.id !== now.org.id)
        channel.current?.postMessage("switch-org" satisfies SessionNews);
    },
    [refresh, show],
  );

  useEffect(() => {
    const opened = openChannel();
    if (!opened) return;
    channel.current = opened;
    opened.onmessage = (e: MessageEvent<unknown>) => {
      if (e.data === "signout") {
        clearDrafts();
        show(null);
      }
      // A tab on the sign-in page stays there: someone may be typing in it.
      // When the server cannot be asked, the tab keeps its view and the workspace guard refuses its writes.
      else if (e.data === "switch-org" && shown.current !== null) refresh().catch(() => undefined);
    };
    return () => {
      channel.current = undefined;
      opened.close();
    };
  }, [refresh, show]);

  useEffect(() => {
    // Earlier builds kept a shared token and a free-text signer here; neither is used now.
    try {
      localStorage.removeItem("concord.token");
      localStorage.removeItem("concord.author");
    } catch {
      // Storage can be unavailable; nothing depends on it.
    }
    api<AuthConfig>("/auth/config")
      .then(setConfig)
      .then(() => adopt())
      .catch((e: Error) => setError(e.message));
  }, [adopt]);

  useEffect(() => {
    const on = () => show(null);
    addEventListener(UNAUTHORIZED, on);
    return () => removeEventListener(UNAUTHORIZED, on);
  }, [show]);

  const setNetwork = useCallback((next: Network) => {
    pick(next);
    try {
      localStorage.setItem(NETWORK_KEY, next);
    } catch {
      // The choice still holds for this visit.
    }
  }, []);

  const signOut = useCallback(async () => {
    await api("/auth/signout", { method: "POST" }).catch(() => undefined);
    await adopt(null);
  }, [adopt]);

  const value = useMemo<Session | null>(() => {
    if (!config || me === undefined) return null;
    const chosen = network && config.networks.includes(network) ? network : config.defaultNetwork;
    return { config, me, adopt, signOut, network: chosen, setNetwork };
  }, [config, me, adopt, signOut, network, setNetwork]);

  if (!value) return <>{fallback(error)}</>;
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
