# Shared Web UI Components (`apps/web/src/ui.tsx`)

All reusable hooks, formatting helpers, and UI primitives for the Concord dashboard live in [`apps/web/src/ui.tsx`](../apps/web/src/ui.tsx).

## Required Formatting Components

Always use these exports rather than ad-hoc formatting so numbers, addresses, and timestamps stay consistent and accessible across the dashboard:

- **Amounts / token quantities:** Use `<Units value={amount} signed? />` (and `trimFractionalZeros(value)` when formatting raw decimal strings). Never format token amounts with `Number().toFixed()` or floating-point math.
- **Stellar addresses:** Use `<Addr value={address} />` (backed by `short(value)`). It renders a truncated monospace address with click-to-copy and full-address title/tooltip.
- **Transaction hashes:** Use `<Tx hash={txHash} />` (reads `NetworkContext` to link to the right Stellar explorer).
- **Times:** Use `when(iso)` for UTC table/display timestamps, `localToIso(value)` to convert `<input type="datetime-local">` values to ISO-8601 UTC, and `LOCAL_TIME_HINT` in `Field` hints beside datetime inputs.

---

## Context & Hooks

### `NetworkContext`
- **Signature:** `createContext<Network>("mainnet")`
- **Contract:** Provides the active Stellar network (`"mainnet" | "testnet"`) to components like `Tx` so explorer links target the right network.

### `useLoad`
- **Signature:** `useLoad<T>(load: () => Promise<T>, deps: unknown[]) => { data?: T; error?: string; loading: boolean; reload: () => void }`
- **Contract:** Runs an async loader when `deps` change and ignores stale responses on unmount/re-run. Use `loading && !data` to show `<Skeleton />` only on the first load so subsequent reloads keep existing content visible.
```tsx
const { data, error, loading, reload } = useLoad(() => api<Holdings>(`/assets/${asset.id}/holdings`), [asset.id]);
if (loading && !data) return <Skeleton rows={8} />;
```

### `useAction`
- **Signature:** `useAction() => { busy: boolean; error?: string; run: (fn: () => Promise<unknown>) => Promise<boolean> }`
- **Contract:** Wraps a mutation or form submission. Sets `busy` while in flight, captures errors into `error`, and returns `true` on success or `false` on failure so callers can reset form state conditionally.
```tsx
const save = useAction();
const ok = await save.run(() => api("/org", { method: "PATCH", body: { name } }));
if (ok) setSaved("Saved.");
```

---

## Buttons & Form Controls

### `Button`
- **Props:** `variant?: "default" | "primary" | "danger" | "quiet"`, `busy?: boolean`, plus native `<button>` props.
- **A11y / Contract:** Defaults to `type="button"` (pass `type="submit"` inside forms). Disables itself when `busy` or `disabled` is true.
```tsx
<Button variant="primary" busy={save.busy} type="submit">Save</Button>
```

### `LinkButton`
- **Props:** `variant?: "default" | "primary" | "danger" | "quiet"`, plus native `<a>` props.
- **Contract:** Renders an anchor styled identically to `Button` (used for full-page navigation such as OAuth redirects).
```tsx
<LinkButton href="/api/auth/google/start?link=1">Connect Google</LinkButton>
```

### `Segmented`
- **Props:** `label: string`, `value: T`, `options: Array<{ value: T; label: string }>`, `onChange: (value: T) => void`.
- **A11y / Contract:** Renders a `role="radiogroup"` with `aria-label={label}` and `role="radio"` / `aria-checked` buttons (used for the Mainnet/Testnet switch).
```tsx
<Segmented label="Network" value={network} options={[{ value: "mainnet", label: "Mainnet" }]} onChange={setNetwork} />
```

### `Field`
- **Props:** `label: string`, `hint?: string`, `children: ReactNode`.
- **A11y / Contract:** Wraps `<label>` around the label text, input child, and optional hint so screen readers and clicks associate the label with the control.
```tsx
<Field label="Display name" hint="Optional."><input value={name} onChange={(e) => setName(e.target.value)} className={inputClass} /></Field>
```

### `inputClass`
- **Type:** `string`
- **Contract:** Shared Tailwind class string for `<input>`, `<select>`, and `<textarea>` elements inside `Field`.

---

## Status & Badges

### `Badge`
- **Props:** `tone: "neutral" | "ok" | "warn" | "bad"`, `children: ReactNode`.
- **Contract:** Compact inline status pill.
```tsx
<Badge tone="neutral">Off register</Badge>
```

### `StatusBadge`
- **Props:** `status: string`.
- **Contract:** Maps Concord domain statuses (`clean`, `matched`, `active`, `resolved`, `breaks`, `frozen`, `acknowledged`, `open`, `pending`, `scheduled`, etc.) to the right `Badge` tone and human-readable label.
```tsx
<StatusBadge status={run.status} />
```

---

## Formatting & Domain Display

### `short`
- **Signature:** `short(value: string): string`
- **Contract:** Shortens long Stellar addresses and transaction hashes to `prefix…suffix` for compact display.

### `Addr`
- **Props:** `value: string | null | undefined`.
- **A11y / Contract:** Renders a shortened Stellar address button with click-to-copy and full-address `title`. Must be used for all Stellar addresses.
```tsx
<Addr value={holder.address} />
```

### `Tx`
- **Props:** `hash: string | null | undefined`.
- **A11y / Contract:** Renders a shortened transaction hash linking externally (`target="_blank" rel="noreferrer"`) to Stellar Expert for the active `NetworkContext`.
```tsx
<Tx hash={event.txHash} />
```

### `trimFractionalZeros`
- **Signature:** `trimFractionalZeros(value: string): string`
- **Contract:** Strips trailing fractional zeros from a decimal string (e.g. `"100.5000000"` → `"100.5"`, `"100.0000000"` → `"100"`).

### `Units`
- **Props:** `value: string | null | undefined`, `signed?: boolean`.
- **Contract:** Formats token unit strings in tabular numerals (`num`), trimming trailing zeros and optionally prefixing `+` for positive values when `signed` is true. Must be used for all token amounts.
```tsx
<Units value={run.summary.supplyDifference} signed />
```

### `when`
- **Signature:** `when(iso: string | null | undefined): string`
- **Contract:** Formats an ISO-8601 timestamp into a concise UTC string for tables and metadata. Must be used for displaying timestamps.

### `localToIso`
- **Signature:** `localToIso(value: string): string`
- **Contract:** Converts a `<input type="datetime-local">` value in the browser's local timezone into an ISO-8601 UTC string for API requests.

### `LOCAL_TIME_HINT`
- **Type:** `string`
- **Contract:** Standard hint string (`Your local time (<IANA zone>). Tables show UTC.`) for `Field` hints on datetime inputs.

---

## Feedback, Errors & Files

### `ErrorNote`
- **Props:** `message: string`.
- **A11y / Contract:** Renders a `role="alert"` error banner with an icon. Use for API/form errors.
```tsx
{error && <ErrorNote message={error} />}
```

### `Notice`
- **Props:** `children: ReactNode`.
- **Contract:** Renders an informational/warning callout box (e.g. scheduled corporate actions or incomplete history).
```tsx
<Notice>The indexed chain has not reached the record time yet.</Notice>
```

### `IssueList`
- **Props:** `issues: Issue[]`, `what: string`.
- **Contract:** Renders a list of CSV parse/validation issues (row number, field, message) returned by register, journal, or instruction uploads.
```tsx
<IssueList issues={issues} what="register" />
```

### `TemplateLink`
- **Props:** `kind: "register" | "journal" | "instructions"`.
- **Contract:** Renders a download link for `/api/templates/<kind>`.
```tsx
<TemplateLink kind="register" />
```

### `ErrorBoundary`
- **Props:** `children: ReactNode`.
- **Contract:** React error boundary class component that catches render exceptions and displays a fallback error state with a reload action.
```tsx
<ErrorBoundary><App /></ErrorBoundary>
```

### `readFile`
- **Signature:** `readFile(file: File | undefined | null): Promise<string>`
- **Contract:** Validates that a file was selected (throwing `"Choose a CSV file first"` otherwise) and reads its text content.

---

## Layout & Data Display

### `Empty`
- **Props:** `title: string`, `children?: ReactNode`.
- **Contract:** Renders a centered empty-state panel with a heading and explanatory copy.
```tsx
<Empty title="No holders at this time">No balances existed at the chosen instant.</Empty>
```

### `Skeleton`
- **Props:** `rows?: number` (default `5`).
- **A11y / Contract:** Renders animated placeholder rows while `loading && !data` is true.
```tsx
{loading && !data && <Skeleton rows={8} />}
```

### `Section`
- **Props:** `title: string`, `aside?: ReactNode`, `children: ReactNode`.
- **Contract:** Groups a titled dashboard section (`<h2>`) with optional right-aligned controls in `aside`.
```tsx
<Section title="Breaks" aside={<span className="text-xs text-muted">Ledger 100</span>}>{content}</Section>
```

### `Figures`
- **Props:** `items: Array<{ label: string; value: ReactNode; tone?: "bad" | "ok" }>`.
- **Contract:** Renders a responsive `<dl>` grid of key summary metrics (e.g. Units outstanding, Holders, Open breaks).
```tsx
<Figures items={[{ label: "Open breaks", value: 0, tone: "ok" }]} />
```

### `TableWrap`
- **Props:** `children: ReactNode`.
- **Contract:** Provides horizontal overflow scrolling and bordered surface styling around `<table className="tbl">`.
```tsx
<TableWrap><table className="tbl">...</table></TableWrap>
```
