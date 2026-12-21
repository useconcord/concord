import { useMemo, useState } from "react";
import { api, type AssetSummary, type Holdings as HoldingsData } from "../api";
import { downloadCsv, serializeCsv } from "../csv";
import {
  Addr,
  Badge,
  Button,
  Empty,
  ErrorNote,
  Field,
  Figures,
  LOCAL_TIME_HINT,
  Notice,
  Skeleton,
  StatusBadge,
  PagedTable,
  TableWrap,
  Units,
  inputClass,
  localToIso,
  useLoad,
  when,
} from "../ui";

type HoldingSort = "units" | "share" | "status";
type StatusFilter = "all" | "active" | "frozen" | "not_seen" | "off_register";

export function holdingsToCsv(holders: HoldingsData["holders"]): string {
  return serializeCsv(
    ["address", "units", "share", "status", "off_register"],
    holders.map((h) => [
      h.address,
      h.units,
      `${h.share.toFixed(2)}%`,
      h.status ?? "not_seen",
      h.ignored ? "yes" : "no",
    ]),
  );
}

export function Holdings({ asset }: { asset: AssetSummary }) {
  const [asOf, setAsOf] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [sortBy, setSortBy] = useState<HoldingSort>("units");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const query = asOf ? `?asOf=${encodeURIComponent(localToIso(asOf))}` : "";
  const { data, error, loading } = useLoad(
    () => api<HoldingsData>(`/assets/${asset.id}/holdings${query}`),
    [asset.id, query, asset.syncedLedger],
  );

  const toggleSort = (col: HoldingSort) => {
    if (sortBy === col) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir(col === "status" ? "asc" : "desc");
    }
  };

  const ariaSort = (col: HoldingSort): "ascending" | "descending" | "none" =>
    sortBy === col ? (sortDir === "asc" ? "ascending" : "descending") : "none";

  const sortArrow = (col: HoldingSort) => (sortBy === col ? (sortDir === "asc" ? " ↑" : " ↓") : "");

  const q = search.trim().toLowerCase();
  const visibleHolders = useMemo(() => (data?.holders ?? [])
    .filter((h) => !q || h.address.toLowerCase().includes(q))
    .filter((h) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "active") return h.status === "active";
      if (statusFilter === "frozen") return h.status === "frozen";
      if (statusFilter === "not_seen") return !h.status;
      return Boolean(h.ignored);
    })
    .slice()
    .sort((a, b) => {
      let cmp = 0;
      if (sortBy === "units") cmp = Number(a.units) - Number(b.units);
      else if (sortBy === "share") cmp = a.share - b.share;
      else cmp = (a.status ?? "").localeCompare(b.status ?? "");
      if (cmp === 0) cmp = a.address.localeCompare(b.address);
      return sortDir === "asc" ? cmp : -cmp;
    }), [data?.holders, q, statusFilter, sortBy, sortDir]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="max-w-xs">
          <Field label="As of" hint={`Empty shows the latest indexed ledger. ${LOCAL_TIME_HINT}`}>
            <input
              type="datetime-local"
              value={asOf}
              onChange={(e) => setAsOf(e.target.value)}
              className={inputClass}
            />
          </Field>
        </div>
        {data && data.holders.length > 0 && (
          <Button
            type="button"
            onClick={() => {
              const stamp = (data.asOf ?? "latest").replace(/[:.]/g, "-");
              downloadCsv(`${asset.code}-holdings-${stamp}.csv`, holdingsToCsv(data.holders));
            }}
          >
            Download CSV
          </Button>
        )}
      </div>
      {error && <ErrorNote message={error} />}
      {loading && !data && <Skeleton rows={8} />}
      {data && (
        <>
          {data.incomplete.length > 0 && (
            <Notice>
              {data.incomplete.length} {data.incomplete.length === 1 ? "holder has" : "holders have"} a negative derived
              balance: the asset has history from before the indexed range. Rebuild its history from the asset's
              Settings to take fresh opening balances.
            </Notice>
          )}
          <Figures
            items={[
              { label: "Units outstanding", value: <Units value={data.supply} /> },
              { label: "Holders", value: data.holderCount },
              { label: "As of", value: <span className="text-sm font-medium">{when(data.asOf)}</span> },
              { label: "Last ledger applied", value: <span className="num">{data.ledger}</span> },
            ]}
          />
          {data.holders.length === 0 ? (
            <Empty title="No holders at this time">
              {asset.state === "indexing"
                ? "Holdings appear here once the asset's opening balances have been read."
                : "No balances existed for this asset at the chosen instant."}
            </Empty>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search address…"
                    aria-label="Search holders by address"
                    className={`${inputClass} w-64`}
                  />
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                    aria-label="Filter by status"
                    className={inputClass}
                  >
                    <option value="all">All statuses</option>
                    <option value="active">Active</option>
                    <option value="frozen">Frozen</option>
                    <option value="not_seen">Not seen</option>
                    <option value="off_register">Off register</option>
                  </select>
                </div>
                <span className="text-xs text-muted">
                  {visibleHolders.length} of {data.holders.length} holders
                </span>
              </div>
              <PagedTable rowCount={visibleHolders.length} rowHeight={44} label="Holdings">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Address</th>
                      <th className="r" aria-sort={ariaSort("units")}>
                        <button
                          type="button"
                          className="font-medium hover:underline"
                          onClick={() => toggleSort("units")}
                        >
                          Units{sortArrow("units")}
                        </button>
                      </th>
                      <th className="r" aria-sort={ariaSort("share")}>
                        <button
                          type="button"
                          className="font-medium hover:underline"
                          onClick={() => toggleSort("share")}
                        >
                          Share{sortArrow("share")}
                        </button>
                      </th>
                      <th aria-sort={ariaSort("status")}>
                        <button
                          type="button"
                          className="font-medium hover:underline"
                          onClick={() => toggleSort("status")}
                        >
                          Status{sortArrow("status")}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleHolders.map((h, i) => (
                      <tr key={h.address}>
                        <td>
                          <span className="flex items-center gap-2">
                            <Addr value={h.address} />
                            {h.ignored && <Badge tone="neutral">Off register</Badge>}
                          </span>
                        </td>
                        <td className="r">
                          <Units value={h.units} />
                        </td>
                        <td className="r num">{h.share.toFixed(2)}%</td>
                        <td>
                          {h.status ? (
                            <StatusBadge status={h.status} />
                          ) : (
                            <span className="text-xs text-muted">Not seen</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </PagedTable>
            </div>
          )}
        </>
      )}
    </div>
  );
}
