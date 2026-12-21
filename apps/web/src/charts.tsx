import { useId, useState, type PointerEvent, type ReactNode } from "react";
import type { RunSummary } from "./api";
import { Button, Section, TableWrap, Units, when } from "./ui";

/** One run on a chart. `value` is the exact figure as text; the picture only approximates it. */
export interface TrendPoint {
  id: number;
  asOf: string;
  value: string;
}

// The drawing's own units. It scales to the width it is given and keeps its shape.
const WIDTH = 240;
const HEIGHT = 56;
const PAD = 6;

// Only where a mark is drawn and which run is highest. Every figure shown is the original text.
const size = (p: TrendPoint) => Number(p.value) || 0;

function extremes(points: TrendPoint[]): { low: TrendPoint; high: TrendPoint } {
  let low = points[0]!;
  let high = points[0]!;
  for (const p of points) {
    if (size(p) < size(low)) low = p;
    if (size(p) > size(high)) high = p;
  }
  return { low, high };
}

/**
 * A line of one figure across runs, oldest first, with its values in a table behind a button.
 * `zero` draws the zero line and keeps it in view; leave it off where zero would flatten the line.
 * No colour is written here: the marks use the tokens in index.css, so they follow the theme.
 */
export function TrendChart({
  title,
  points,
  zero = false,
  signed = false,
  hint,
}: {
  title: string;
  points: TrendPoint[];
  zero?: boolean;
  signed?: boolean;
  hint?: ReactNode;
}) {
  const [hovered, setHovered] = useState<number>();
  const [open, setOpen] = useState(false);
  const heading = useId();
  const last = points.at(-1);

  if (!last) {
    return (
      <section aria-labelledby={heading} className="flex min-w-0 flex-col gap-1">
        <h3 id={heading} className="text-xs text-muted">
          {title}
        </h3>
        <p className="text-[13px] text-muted">No runs yet.</p>
      </section>
    );
  }

  const { low, high } = extremes(points);
  const min = zero ? Math.min(0, size(low)) : size(low);
  const max = zero ? Math.max(0, size(high)) : size(high);
  const steps = points.length - 1;
  const x = (i: number) => (steps === 0 ? WIDTH / 2 : PAD + (i / steps) * (WIDTH - 2 * PAD));
  // A flat line has no range to scale by. It sits on the zero line when there is one, else in the middle.
  const y = (v: number) =>
    max === min ? (zero ? HEIGHT - PAD : HEIGHT / 2) : PAD + ((max - v) / (max - min)) * (HEIGHT - 2 * PAD);

  const active = hovered === undefined ? undefined : points[hovered];
  const shown = active ?? last;
  const at = active ? hovered! : steps;
  const follow = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const along = (((e.clientX - box.left) / box.width) * WIDTH - PAD) / (WIDTH - 2 * PAD);
    setHovered(Math.round(Math.min(1, Math.max(0, along)) * steps));
  };

  const description =
    steps === 0
      ? `${title}: one run, as of ${when(last.asOf)}, ${last.value}.`
      : `${title}: ${points.length} runs from ${when(points[0]!.asOf)} to ${when(last.asOf)}. ` +
        `First ${points[0]!.value}, latest ${last.value}, lowest ${low.value}, highest ${high.value}.`;

  return (
    <section aria-labelledby={heading} className="flex min-w-0 flex-col gap-1">
      <h3 id={heading} className="text-xs text-muted">
        {title}
      </h3>
      {/* On two lines, so a longer figure under the pointer does not move the chart. */}
      <p className="flex flex-col">
        <span className="font-semibold">
          <Units value={shown.value} signed={signed} />
        </span>
        <span className="text-xs text-muted">{when(shown.asOf)}</span>
      </p>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={description}
        className="block w-full"
        onPointerMove={follow}
        onPointerLeave={() => setHovered(undefined)}
      >
        {zero && <line x1={0} x2={WIDTH} y1={y(0)} y2={y(0)} className="stroke-line-strong" strokeWidth={1} />}
        {active && <line x1={x(at)} x2={x(at)} y1={0} y2={HEIGHT} className="stroke-line-strong" strokeWidth={1} />}
        {steps > 0 && (
          <polyline
            points={points.map((p, i) => `${x(i).toFixed(2)},${y(size(p)).toFixed(2)}`).join(" ")}
            fill="none"
            className="stroke-accent"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}
        <circle cx={x(at)} cy={y(size(shown))} r={4} className="fill-accent stroke-bg" strokeWidth={2} />
      </svg>
      <p className="text-xs text-muted">
        {steps === 0 ? (
          "One run so far. A trend needs two."
        ) : (
          <>
            Lowest{" "}
            <span className="text-text">
              <Units value={low.value} />
            </span>
            , highest{" "}
            <span className="text-text">
              <Units value={high.value} />
            </span>
            , {points.length} runs
          </>
        )}
      </p>
      {hint && <p className="text-xs text-muted">{hint}</p>}
      <div>
        <Button aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} table: ${title}`} onClick={() => setOpen(!open)}>
          {open ? "Hide table" : "Show table"}
        </Button>
      </div>
      {open && (
        <TableWrap>
          {/* Up to 200 runs: it scrolls, so the keyboard has to be able to reach it. */}
          <div role="region" aria-label={`${title}, table`} tabIndex={0} className="max-h-64 overflow-y-auto">
            <table className="tbl">
              <caption className="sr-only">{title}, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Run</th>
                  <th scope="col">As of</th>
                  <th scope="col" className="r">
                    Value
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...points].reverse().map((p) => (
                  <tr key={p.id}>
                    <td className="num">{p.id}</td>
                    <td className="text-[13px]">{when(p.asOf)}</td>
                    <td className="r">
                      <Units value={p.value} signed={signed} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </TableWrap>
      )}
    </section>
  );
}

/** How an asset's reconciliations have moved, from the run summaries the tab already loads. */
export function RunTrends({ runs }: { runs: RunSummary[] }) {
  // By the moment each run describes, so importing an older register late does not bend the line.
  const ordered = [...runs].sort((a, b) => Date.parse(a.asOf) - Date.parse(b.asOf) || a.id - b.id);
  const series = (value: (run: RunSummary) => string): TrendPoint[] =>
    ordered.map((run) => ({ id: run.id, asOf: run.asOf, value: value(run) }));
  return (
    <Section title="Trends" aside={<span className="text-xs text-muted">Runs in order of their as-of time</span>}>
      <div className="grid gap-6 md:grid-cols-3">
        <TrendChart
          title="Open breaks by run"
          points={series((run) => String(run.openBreaks))}
          zero
          hint="Breaks still open in each run. One signed off since is not counted."
        />
        <TrendChart
          title="Supply difference by run"
          points={series((run) => run.summary.supplyDifference)}
          zero
          signed
          hint="Units on chain less units on the register."
        />
        <TrendChart title="Units on chain by run" points={series((run) => run.summary.chainSupply)} />
      </div>
    </Section>
  );
}
