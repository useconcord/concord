import { ArrowsClockwise, GearSix, SignOut } from "@phosphor-icons/react";
import { lazy, Suspense, useEffect, useState } from "react";
import {
  DIFFERENT_WORKSPACE,
  api,
  isDifferentWorkspace,
  type AssetSummary,
  type Network,
  type Overview as OverviewData,
} from "./api";
import { EphemeralNotice, Invite, Reset, SignIn, SignUp, googleError } from "./Auth";
import { Overview } from "./Overview";
import { SessionProvider, useMe, useSession } from "./session";
import { focusRouteContent } from "./navigationFocus";
import { TABS, useRoute, type Route, type TabKey } from "./route";
import { APP_TITLE, routeDocumentTitle, useDocumentTitle } from "./title";
import {
  Addr,
  Badge,
  Button,
  DisplayPrefsContext,
  DEFAULT_EXPLORER_URL,
  ErrorBoundary,
  ErrorNote,
  ExplorerContext,
  Field,
  NetworkContext,
  Notice,
  Segmented,
  Skeleton,
  Units,
  inputClass,
  readStoredLocaleNumbers,
  readStoredTimeZone,
  setDisplayTimeZone,
  useAction,
  when,
  writeStoredLocaleNumbers,
  writeStoredTimeZone,
  type TimeZoneMode,
} from "./ui";

// The signed-out page needs none of these, so they load when first opened. This keeps the
// first download inside the script budget in lighthouserc.json.
const Settings = lazy(() => import("./Settings").then((m) => ({ default: m.Settings })));
const Actions = lazy(() => import("./tabs/Actions").then((m) => ({ default: m.Actions })));
const Controls = lazy(() => import("./tabs/Controls").then((m) => ({ default: m.Controls })));
const Events = lazy(() => import("./tabs/Events").then((m) => ({ default: m.Events })));
const Export = lazy(() => import("./tabs/Export").then((m) => ({ default: m.Export })));
const Holdings = lazy(() => import("./tabs/Holdings").then((m) => ({ default: m.Holdings })));
const ProofPage = lazy(() => import("./ProofPage").then((m) => ({ default: m.ProofPage })));
const Reconciliation = lazy(() => import("./tabs/Reconciliation").then((m) => ({ default: m.Reconciliation })));

const NETWORK_LABEL: Record<Network, string> = { mainnet: "Mainnet", testnet: "Testnet" };

export function AssetSettings({ asset, onChange, onClose }: { asset: AssetSummary; onChange: () => void; onClose: () => void }) {
  const me = useMe();
  const [name, setName] = useState(asset.name);
  const [ignore, setIgnore] = useState(asset.ignore.join("\n"));
  const [confirming, setConfirming] = useState(false);
  const save = useAction();
  const rebuild = useAction();
  const remove = useAction();
  const history =
    asset.startMode === "baseline"
      ? `Opening balances from Horizon at ledger ${asset.baselineLedger ?? "…"}, events from ${asset.startLedger ?? "…"}`
      : asset.startMode === "window"
        ? `No opening balances; events from ledger ${asset.startLedger ?? "…"}`
        : `Replayed from ledger ${asset.startLedger ?? "…"}`;
  return (
    <section aria-label="Asset settings" className="flex flex-col gap-6 rounded border border-line bg-surface p-4">
      <dl className="grid grid-cols-[120px_1fr] gap-y-2 text-[13px]">
        <dt className="text-muted">Contract</dt>
        <dd>
          <Addr value={asset.id} />
        </dd>
        <dt className="text-muted">Network</dt>
        <dd>{NETWORK_LABEL[asset.network]}</dd>
        <dt className="text-muted">Decimals</dt>
        <dd className="num">{asset.decimals}</dd>
        <dt className="text-muted">History</dt>
        <dd>{history}</dd>
      </dl>

      <form
        className="grid gap-4 md:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save.run(async () => {
            await api(`/assets/${asset.id}`, {
              method: "PATCH",
              body: { name: name.trim(), ignore: ignore.split(/[\s,]+/).filter(Boolean) },
            });
            onChange();
            onClose();
          });
        }}
      >
        <Field label="Display name">
          <input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} maxLength={120} required />
        </Field>
        <Field
          label="Addresses kept off the register"
          hint="Issuer treasury or distribution accounts, one per line. Their balances are not compared with the register."
        >
          <textarea value={ignore} onChange={(e) => setIgnore(e.target.value)} rows={3} spellCheck={false} className={`${inputClass} num h-auto py-1.5`} />
        </Field>
        {save.error && (
          <div className="md:col-span-2">
            <ErrorNote message={save.error} />
          </div>
        )}
        <div className="flex gap-2 md:col-span-2">
          <Button variant="primary" busy={save.busy} type="submit">
            Save
          </Button>
          <Button onClick={onClose}>Close</Button>
        </div>
      </form>

      <div className="flex flex-col items-start gap-2 border-t border-line pt-4">
        <p className="max-w-[65ch] text-[13px] text-muted">
          Rebuilding discards the indexed events and reads the asset again
          {asset.issuer ? " from fresh opening balances" : " from the oldest ledger the network still keeps"}. Use it
          after a gap in indexing. Registers, journals, instructions, past reconciliations and sign-offs are kept.
        </p>
        {rebuild.error && <ErrorNote message={rebuild.error} />}
        <Button
          busy={rebuild.busy}
          onClick={() =>
            void rebuild.run(async () => {
              await api(`/assets/${asset.id}/rebuild`, { method: "POST" });
              onChange();
              onClose();
            })
          }
        >
          Rebuild history
        </Button>
      </div>

      <div className="flex flex-col items-start gap-2 border-t border-line pt-4">
        <p className="max-w-[65ch] text-[13px] text-muted">
          Stopping removes {asset.code} from this workspace together with every register, journal, instruction,
          reconciliation, corporate action and sign-off recorded against it. It cannot be undone.
        </p>
        {remove.error && <ErrorNote message={remove.error} />}
        {me.role !== "owner" ? (
          <p className="text-[13px]">Only a workspace owner can stop watching an asset.</p>
        ) : !confirming ? (
          <Button variant="danger" onClick={() => setConfirming(true)}>
            Stop watching
          </Button>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              busy={remove.busy}
              onClick={() =>
                void remove.run(async () => {
                  await api(`/assets/${asset.id}`, { method: "DELETE" });
                  location.hash = "#/";
                  onChange();
                })
              }
            >
              Delete {asset.code} and its books
            </Button>
            <Button onClick={() => setConfirming(false)}>Keep it</Button>
          </div>
        )}
      </div>
    </section>
  );
}

export function AssetHeader({ asset, onChange }: { asset: AssetSummary; onChange: () => void }) {
  const { busy, error, run } = useAction();
  const [settings, setSettings] = useState(false);
  const rebuild = useAction();
  const indexing = asset.state === "indexing";
  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {asset.name}
            {asset.network === "testnet" && <Badge tone="warn">Testnet</Badge>}
          </h1>
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
            <span className="num">{asset.code}</span>
            {asset.issuer && (
              <span className="flex items-center gap-1">
                Issuer <Addr value={asset.issuer} />
              </span>
            )}
            {!indexing && (
              <span>
                <Units value={asset.supply} /> units, {asset.holderCount.toLocaleString()} holders
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="mr-1 text-right text-xs text-muted">
            {indexing ? (
              "Not indexed yet"
            ) : (
              <>
                Indexed to ledger <span className="num">{asset.syncedLedger ?? "none"}</span>
                <span className="block">{when(asset.syncedAt)}</span>
              </>
            )}
          </span>
          <Button
            busy={busy}
            onClick={() =>
              void run(async () => {
                await api(`/assets/${asset.id}/sync`, { method: "POST" });
                onChange();
              })
            }
          >
            <ArrowsClockwise size={16} />
            Sync
          </Button>
          <Button onClick={() => setSettings(!settings)} aria-expanded={settings}>
            <GearSix size={16} />
            Settings
          </Button>
        </div>
      </div>
      {error && <ErrorNote message={error} />}
      {settings && <AssetSettings asset={asset} onChange={onChange} onClose={() => setSettings(false)} />}

      {indexing && !asset.syncError && (
        <p role="status" className="rounded bg-sunken px-3 py-2 text-[13px]">
          {asset.startMode === "baseline"
            ? "Reading opening balances from Horizon, then recent events. A widely held asset takes a minute or two. Figures appear here when it is done."
            : "Finding where the indexed history starts. Figures appear here when it is done."}
        </p>
      )}
      {asset.syncError && (
        <div className="flex flex-col items-start gap-2">
          <ErrorNote
            message={
              indexing
                ? `Indexing has not started: ${asset.syncError} Concord keeps trying.`
                : `Indexing is failing, so the figures below stop at ${when(asset.syncedAt)}. ${asset.syncError}`
            }
          />
          {/rebuild/i.test(asset.syncError) && (
            <Button
              busy={rebuild.busy}
              onClick={() =>
                void rebuild.run(async () => {
                  await api(`/assets/${asset.id}/rebuild`, { method: "POST" });
                  onChange();
                })
              }
            >
              Rebuild history
            </Button>
          )}
          {rebuild.error && <ErrorNote message={rebuild.error} />}
        </div>
      )}
      {!indexing && asset.startMode === "window" && (
        <Notice>
          No opening balances are available for a contract token, so holdings here count only movements since{" "}
          {asset.historyFrom ? `about ${when(asset.historyFrom)}` : `ledger ${asset.startLedger}`}. Anything held before
          then is missing from every balance on these pages.
        </Notice>
      )}
      {!indexing && asset.incomplete && asset.startMode !== "window" && (
        <Notice>
          Some holders come out with a negative balance, which means this asset has history from before the indexed
          range. Open Settings and rebuild its history to take fresh opening balances.
        </Notice>
      )}
    </header>
  );
}

function formatAgo(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 5) return "just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h ago`;
}

/** Shown over the page once the session is in another workspace, where nothing on it can work any more. */
function DifferentWorkspace({ orgName, onReload }: { orgName: string; onReload: () => Promise<void> }) {
  const { busy, error, run } = useAction();
  return (
    <div
      role="alertdialog"
      aria-labelledby="different-workspace-title"
      aria-describedby="different-workspace-detail"
      className="fixed inset-x-0 top-0 z-20 border-b border-line bg-surface px-4 py-3"
    >
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <p id="different-workspace-title" className="text-[13px] font-medium">
            You switched workspace in another tab
          </p>
          <p id="different-workspace-detail" className="text-[13px] text-muted">
            This tab still shows {orgName} and has stopped updating. Reload to continue. Anything not saved here will be
            lost.
          </p>
          {error && <ErrorNote message={error} />}
        </div>
        <Button variant="primary" busy={busy} autoFocus onClick={() => void run(onReload)}>
          Reload
        </Button>
      </div>
    </div>
  );
}

function Shell({ route }: { route: Route }) {
  const me = useMe();
  const { adopt, config, network, setNetwork, signOut } = useSession();
  const [stale, setStale] = useState(false);
  const [data, setData] = useState<OverviewData>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<number>();
  const [failCount, setFailCount] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [timeZone, setTimeZoneState] = useState<TimeZoneMode>(() => {
    const initial = readStoredTimeZone();
    setDisplayTimeZone(initial);
    return initial;
  });
  const [localeNumbers, setLocaleNumbersState] = useState<boolean>(readStoredLocaleNumbers);
  const reload = () => setTick((t) => t + 1);

  const changeTimeZone = (next: TimeZoneMode) => {
    setDisplayTimeZone(next);
    setTimeZoneState(next);
    writeStoredTimeZone(next);
  };

  const changeLocaleNumbers = (next: boolean) => {
    setLocaleNumbersState(next);
    writeStoredLocaleNumbers(next);
  };

  useEffect(() => {
    const on = () => setStale(true);
    addEventListener(DIFFERENT_WORKSPACE, on);
    return () => removeEventListener(DIFFERENT_WORKSPACE, on);
  }, []);

  useEffect(() => {
    let live = true;
    setRefreshing(true);
    api<OverviewData>("/overview")
      .then((d) => {
        if (!live) return;
        setData(d);
        setError(undefined);
        setLastUpdated(Date.now());
        setNowMs(Date.now());
        setFailCount(0);
      })
      .catch((e: Error) => {
        // The banner says it, once and with a way out.
        if (!live || isDifferentWorkspace(e)) return;
        setError(e.message);
        setFailCount((n) => n + 1);
      })
      .finally(() => {
        if (live) setRefreshing(false);
      });
    return () => {
      live = false;
    };
  }, [tick]);

  useEffect(() => {
    if (lastUpdated === undefined) return;
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [lastUpdated]);

  // The server indexes in the background; keep the figures current without a manual refresh,
  // and look more often while an asset is still being read for the first time.
  const settling = data?.assets.some((a) => a.state === "indexing") ?? false;
  useEffect(() => {
    if (stale) return;
    const id = setInterval(reload, settling ? 4_000 : 30_000);
    return () => clearInterval(id);
  }, [settling, stale]);

  // After signing in, the address still names the sign-in page.
  useEffect(() => {
    if (route.page === "signin" || route.page === "signup" || route.page === "reset") location.hash = "#/";
  }, [route.page]);

  const asset = data?.assets.find((a) => a.id === route.assetId);
  // A link to an asset on the other network brings the switcher with it. This follows the asset
  // the address names, not the switcher: choosing the other network on an asset page navigates
  // away on the next hashchange, and until then the page still names the old asset.
  const assetNetwork = asset?.network;
  useEffect(() => {
    if (assetNetwork) setNetwork(assetNetwork);
  }, [route.assetId, assetNetwork, setNetwork]);

  const shown = data?.assets.filter((a) => a.network === network) ?? [];
  useDocumentTitle(routeDocumentTitle(route, asset, shown));
  const badge = (a: AssetSummary, key: TabKey) =>
    key === "reconciliation" ? a.openBreaks.reconciliation : key === "controls" ? a.openBreaks.controls : key === "actions" ? a.openBreaks.actions : 0;
  const link = (active: boolean) =>
    `whitespace-nowrap rounded px-2 py-1.5 text-[13px] transition-colors duration-150 ${active ? "bg-sunken font-medium" : "text-muted hover:bg-sunken hover:text-text"}`;

  return (
    <ExplorerContext.Provider value={config.explorerUrl || DEFAULT_EXPLORER_URL}>
    <DisplayPrefsContext.Provider value={{ timeZone, localeNumbers }}>
      <NetworkContext.Provider value={asset?.network ?? network}>
        {stale && (
          <DifferentWorkspace
            orgName={me.org.name}
            onReload={async () => {
              // Another workspace, or none, replaces this whole screen. The same one, switched back to
              // meanwhile, carries on from here.
              await adopt();
              setStale(false);
              reload();
            }}
          />
        )}
        <a href="#main" inert={stale} className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-10 focus:rounded focus:bg-surface focus:px-3 focus:py-2">
          Skip to content
        </a>
        <div
          inert={stale}
          className={`mx-auto grid min-h-[100dvh] max-w-[1400px] grid-cols-1 md:grid-cols-[232px_1fr] ${stale ? "opacity-50" : ""}`}
        >
          <aside className="flex flex-col gap-4 border-b border-line px-4 py-4 md:border-b-0 md:border-r md:py-6">
            <div className="flex items-center justify-between gap-2">
              <a href="#/" className="text-base font-semibold tracking-tight">
                Concord
              </a>
              {config.networks.length > 1 && (
                <Segmented
                  label="Network"
                  value={network}
                  options={config.networks.map((n) => ({ value: n, label: NETWORK_LABEL[n] }))}
                  onChange={(next) => {
                    setNetwork(next);
                    if (route.page === "asset") location.hash = "#/";
                  }}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <Segmented
                label="Time zone"
                value={timeZone}
                options={[
                  { value: "utc", label: "UTC" },
                  { value: "local", label: "Local" },
                ]}
                onChange={changeTimeZone}
              />
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted hover:text-text">
                <input
                  type="checkbox"
                  checked={localeNumbers}
                  onChange={(e) => changeLocaleNumbers(e.currentTarget.checked)}
                />
                <span>Locale numbers</span>
              </label>
            </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className={failCount >= 2 ? "font-medium text-warn" : "text-muted"} role="status">
              {failCount >= 2
                ? lastUpdated !== undefined
                  ? `Update failing (last ${formatAgo(nowMs - lastUpdated)})`
                  : "Update failing"
                : lastUpdated !== undefined
                  ? `Updated ${formatAgo(nowMs - lastUpdated)}`
                  : refreshing
                    ? "Updating…"
                    : ""}
            </span>
            <button
              type="button"
              onClick={reload}
              disabled={refreshing}
              className="min-h-6 rounded border border-line px-2 py-0.5 text-xs text-muted hover:text-ink disabled:opacity-50"
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
          </div>
          <nav aria-label="Assets" className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
            <a href="#/" aria-current={route.page === "home" ? "page" : undefined} className={link(route.page === "home")}>
              All assets
            </a>
            {shown.map((a) => {
              const open = a.openBreaks.reconciliation + a.openBreaks.controls + a.openBreaks.actions;
              const active = a.id === route.assetId;
              return (
                <a
                  key={a.id}
                  href={`#/a/${a.id}/${route.tab}`}
                  title={a.name}
                  aria-label={`${a.code}${a.syncError ? ", indexing is failing" : open > 0 ? `, ${open} open ${open === 1 ? "break" : "breaks"}` : ""}`}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center justify-between gap-2 ${link(active)}`}
                >
                  <span className="num">{a.code}</span>
                  {a.syncError ? <Badge tone="warn">!</Badge> : open > 0 && <Badge tone="bad">{open}</Badge>}
                </a>
              );
            })}
          </nav>
          <div className="flex items-center justify-between gap-2 border-t border-line pt-3 md:mt-auto md:flex-col md:items-stretch md:gap-1">
            <div className="min-w-0 px-2 md:pb-1">
              <p className="truncate text-[13px] font-medium" title={me.org.name}>
                {me.org.name}
              </p>
              <p className="truncate text-xs text-muted" title={me.user.email}>
                {me.user.email}
              </p>
            </div>
            <div className="flex gap-1 md:flex-col">
              <a href="#/settings" aria-current={route.page === "settings" ? "page" : undefined} className={`flex items-center gap-2 ${link(route.page === "settings")}`}>
                <GearSix size={16} />
                Settings
              </a>
              <button type="button" onClick={() => void signOut()} className={`flex items-center gap-2 text-left ${link(false)}`}>
                <SignOut size={16} />
                Sign out
              </button>
            </div>
          </div>
        </aside>

        <main id="main" className="flex min-w-0 flex-col gap-6 px-4 py-6 md:px-8">
          <EphemeralNotice />
          {network === "testnet" && route.page !== "settings" && (
            <Notice>Testnet is a practice network. Nothing on these pages is a real security or a real holder.</Notice>
          )}
          <ErrorBoundary key={`${route.page}-${route.assetId ?? ""}-${route.tab}`}>
            <Suspense fallback={<Skeleton rows={8} />}>
              {route.page === "settings" ? (
                <Settings query={route.query} />
              ) : (
                <>
                  {error && <ErrorNote message={data ? `Figures may be out of date. ${error}` : error} />}
                  {!data && !error && <Skeleton rows={8} />}
                  {data && route.page !== "asset" && <Overview assets={shown} network={network} onChange={reload} />}
                  {data && route.page === "asset" && !asset && (
                    <div className="flex flex-col items-start gap-3">
                      <ErrorNote message="This workspace is not watching that asset." />
                      <a href="#/" className="text-[13px] font-medium text-accent hover:underline">
                        All assets
                      </a>
                    </div>
                  )}
                  {asset && (
                    <>
                      <AssetHeader key={asset.id} asset={asset} onChange={reload} />
                      <nav aria-label="Sections" className="flex gap-5 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--line)]">
                        {TABS.map(([key, label]) => {
                          const n = badge(asset, key);
                          const active = key === route.tab;
                          return (
                            <a
                              key={key}
                              href={`#/a/${asset.id}/${key}`}
                              aria-label={n > 0 ? `${label}, ${n} open ${n === 1 ? "break" : "breaks"}` : undefined}
                              aria-current={active ? "page" : undefined}
                              className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 pb-2 text-[13px] transition-colors duration-150 ${active ? "border-accent font-medium text-text" : "border-transparent text-muted hover:text-text"}`}
                            >
                              {label}
                              {n > 0 && <Badge tone="bad">{n}</Badge>}
                            </a>
                          );
                        })}
                      </nav>
                      {route.tab === "reconciliation" && <Reconciliation key={asset.id} asset={asset} onChange={reload} />}
                      {route.tab === "holdings" && <Holdings key={asset.id} asset={asset} />}
                      {route.tab === "actions" && <Actions key={asset.id} asset={asset} assets={shown} onChange={reload} />}
                      {route.tab === "controls" && <Controls key={asset.id} asset={asset} onChange={reload} />}
                      {route.tab === "events" && <Events key={asset.id} asset={asset} />}
                      {route.tab === "export" && <Export key={asset.id} asset={asset} />}
                    </>
                  )}
                </>
              )}
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </NetworkContext.Provider>
    </DisplayPrefsContext.Provider>
    </ExplorerContext.Provider>
  );
}

function Boot({ error }: { error?: string | undefined }) {
  useDocumentTitle(APP_TITLE);
  return (
    <div className="mx-auto flex max-w-sm flex-col gap-4 px-4 pt-24">
      <p className="text-base font-semibold tracking-tight">Concord</p>
      {error ? (
        <>
          <ErrorNote message={error} />
          <div>
            <Button onClick={() => location.reload()}>Try again</Button>
          </div>
        </>
      ) : (
        <Skeleton rows={3} />
      )}
    </div>
  );
}

function Routes() {
  const route = useRoute();
  // Hash routes otherwise preserve the previous scroll position and keyboard focus.
  useEffect(focusRouteContent, [route.page, route.assetId, route.tab, route.token, route.pack]);
  const { me } = useSession();
  const error = googleError(route.query.get("error") ?? undefined);
  if (route.page === "invite" && route.token) return <Invite key={route.token} token={route.token} />;
  // Public, signed in or not: an auditor opens it from a link.
  if (route.page === "proof") {
    return (
      <Suspense fallback={<Boot />}>
        <ProofPage key={`${route.assetId}/${route.pack}`} asset={route.assetId} pack={route.pack} tx={route.query.get("tx") ?? undefined} />
      </Suspense>
    );
  }
  if (!me) {
    if (route.page === "reset" && route.token) return <Reset token={route.token} />;
    return route.page === "signup" ? <SignUp error={error} /> : <SignIn error={error} />;
  }
  // Remounting on a workspace change drops everything loaded for the previous one.
  return <Shell key={me.org.id} route={route} />;
}

export function App() {
  return (
    <SessionProvider fallback={(error) => <Boot error={error} />}>
      <Routes />
    </SessionProvider>
  );
}
