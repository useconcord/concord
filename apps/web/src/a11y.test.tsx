import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Action, AssetSummary, Break, Controls, Holdings, Run, Team } from "./api";
import { SignIn, SignUp } from "./Auth";
import { BreakTable } from "./breaks";
import { Overview } from "./Overview";
import { Settings } from "./Settings";
import { Skeleton } from "./ui";
import { Actions } from "./tabs/Actions";
import { Controls as ControlsTab } from "./tabs/Controls";
import { Events } from "./tabs/Events";
import { Export } from "./tabs/Export";
import { Holdings as HoldingsTab } from "./tabs/Holdings";
import { Reconciliation } from "./tabs/Reconciliation";
import { expectNoViolations, findViolations, type KnownViolation } from "./test/axe";
import { mockApi } from "./test/mockApi";

const { me, session } = vi.hoisted(() => {
  const me = {
    user: {
      id: "user-owner",
      email: "owner@example.com",
      name: "Workspace Owner",
      hasPassword: true,
      hasGoogle: false,
    },
    org: { id: "org-1", name: "Test Workspace" },
    role: "owner" as const,
    orgs: [
      { id: "org-1", name: "Test Workspace", role: "owner" as const },
      { id: "org-2", name: "Second Workspace", role: "member" as const },
    ],
  };
  const session = {
    config: {
      signup: "code" as "open" | "code",
      google: true,
      ephemeral: false,
      networks: ["mainnet", "testnet"],
      defaultNetwork: "mainnet",
    },
    me,
    adopt: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    network: "mainnet",
    setNetwork: vi.fn(),
  };
  return { me, session };
});

vi.mock("./session", () => ({
  useMe: () => me,
  useSession: () => session,
}));

const ISSUER = `G${"A".repeat(54)}B`;
const HOLDER_1 = `G${"B".repeat(54)}C`;
const HOLDER_2 = `G${"C".repeat(54)}D`;
const TX = "ab".repeat(32);

const ready: AssetSummary = {
  id: `C${"A".repeat(55)}`,
  network: "mainnet",
  code: "BOND",
  issuer: ISSUER,
  name: "Example Bond 2030",
  decimals: 7,
  state: "ready",
  startMode: "baseline",
  baselineLedger: 100,
  syncedLedger: 250,
  syncedAt: "2026-06-01T10:00:00.000Z",
  ignore: [],
  supply: "1000000000",
  holderCount: 2,
  eventCount: 14,
  incomplete: false,
  lastRun: { id: 7, asOf: "2026-06-01T00:00:00.000Z", status: "breaks", openBreaks: 2 },
  openBreaks: { reconciliation: 2, controls: 1, actions: 0 },
};
const indexing: AssetSummary = {
  ...ready,
  id: `C${"B".repeat(55)}`,
  code: "NOTE",
  name: "Example Note 2028",
  state: "indexing",
  syncError: "The RPC node did not answer",
  lastRun: null,
  openBreaks: { reconciliation: 0, controls: 0, actions: 0 },
};

function breakOf(over: Partial<Break>): Break {
  return {
    scope: "position",
    type: "QUANTITY_MISMATCH",
    severity: "high",
    key: "position:1",
    fingerprint: "f1",
    message: "The chain holds 100 units more than the register.",
    firstSeen: "2026-05-30T00:00:00.000Z",
    address: HOLDER_1,
    holderIds: ["H-1001"],
    ref: null,
    txHash: TX,
    chainUnits: "1500000000",
    registerUnits: "500000000",
    difference: "1000000000",
    noteScope: "position",
    status: "open",
    note: null,
    noteAuthor: null,
    noteAt: null,
    noteStale: false,
    ...over,
  };
}

const breaks: Break[] = [
  breakOf({}),
  breakOf({
    key: "position:2",
    fingerprint: "f2",
    type: "MISSING_IN_REGISTER",
    address: HOLDER_2,
    holderIds: [],
    registerUnits: null,
    difference: "250000000",
    status: "acknowledged",
    note: "Waiting on the transfer agent",
    noteAuthor: "Workspace Owner",
    noteAt: "2026-06-01T09:00:00.000Z",
  }),
];

const run: Run = {
  id: 7,
  asOf: "2026-06-01T00:00:00.000Z",
  createdAt: "2026-06-01T09:30:00.000Z",
  registerId: 3,
  registerSha256: "cd".repeat(32),
  chainLedger: 250,
  chainBehind: false,
  warnings: [],
  status: "breaks",
  summary: {
    chainSupply: "1000000000",
    registerTotal: "750000000",
    supplyDifference: "250000000",
    unmappedUnits: "0",
    grossDifference: "1250000000",
    chainHolders: 2,
    registerHolders: 1,
    lines: 2,
    matchedLines: 0,
    breakCount: 2,
  },
  lines: [
    {
      address: HOLDER_1,
      holderIds: ["H-1001"],
      chainUnits: "1500000000",
      registerUnits: "500000000",
      difference: "1000000000",
      chainStatus: "authorized",
      registerStatus: "active",
      matched: false,
    },
    {
      address: HOLDER_2,
      holderIds: [],
      chainUnits: "250000000",
      registerUnits: "0",
      difference: "250000000",
      chainStatus: "authorized",
      registerStatus: null,
      matched: false,
    },
  ],
  movement: null,
  breaks,
  openBreaks: 1,
};

const holdings: Holdings = {
  asOf: null,
  ledger: 250,
  supply: "1000000000",
  holderCount: 2,
  incomplete: [],
  holders: [
    { address: HOLDER_1, units: "750000000", share: 0.75, status: "authorized", ignored: false },
    { address: HOLDER_2, units: "250000000", share: 0.25, status: null, ignored: false },
  ],
};

const action: Action = {
  id: 1,
  type: "dividend",
  label: "Q2 coupon",
  recordTime: "2026-06-01T00:00:00.000Z",
  params: { rate: "0.01" },
  state: "breaks",
  reconciledAt: "2026-06-02T08:00:00.000Z",
  snapshot: { ledger: 250, takenAt: "2026-06-01T00:00:00.000Z", holderCount: 2 },
  result: {
    reconciledThrough: "2026-06-02T08:00:00.000Z",
    warnings: [],
    flowAsset: { id: "USDC", code: "USDC" },
    summary: { holders: 2, expectedTotal: "10000000", observedTotal: "7500000", difference: "-2500000", breakCount: 1 },
    lines: [
      {
        address: HOLDER_1,
        basis: "750000000",
        expected: "7500000",
        observed: "7500000",
        difference: "0",
        txHashes: [TX],
        status: "paid",
      },
      {
        address: HOLDER_2,
        basis: "250000000",
        expected: "2500000",
        observed: "0",
        difference: "-2500000",
        txHashes: [],
        status: "unpaid",
      },
    ],
    breaks: [
      breakOf({
        scope: "distribution",
        type: "MISSING",
        key: "dist:1",
        fingerprint: "d1",
        address: HOLDER_2,
        expected: "2500000",
        observed: "0",
        difference: "-2500000",
      }),
    ],
  },
  openBreaks: 1,
};

const controls: Controls = {
  asOf: "2026-06-01T00:00:00.000Z",
  summary: { controls: 2, instructed: 1, uninstructed: 1, unexecuted: 0, pending: 1 },
  records: [
    {
      eventId: "e1",
      type: "clawback",
      account: HOLDER_1,
      units: "1000000",
      ledger: 240,
      closedAt: "2026-05-30T12:00:00.000Z",
      txHash: TX,
      instruction: {
        ref: "INS-1",
        type: "clawback",
        account: HOLDER_1,
        units: "1000000",
        issuedAt: "2026-05-30T10:00:00.000Z",
        approvedBy: "Head of operations",
        reason: "Court order",
      },
    },
    {
      eventId: "e2",
      type: "freeze",
      account: HOLDER_2,
      units: null,
      ledger: 245,
      closedAt: "2026-05-31T12:00:00.000Z",
      txHash: TX,
      instruction: null,
    },
  ],
  pending: [
    {
      ref: "INS-2",
      type: "freeze",
      account: HOLDER_2,
      units: null,
      issuedAt: "2026-05-31T09:00:00.000Z",
      approvedBy: null,
      reason: null,
    },
  ],
  breaks: [
    breakOf({
      scope: "control",
      type: "UNINSTRUCTED_CONTROL",
      key: "control:1",
      fingerprint: "c1",
      address: HOLDER_2,
      difference: null,
      chainUnits: null,
      registerUnits: null,
    }),
  ],
  openBreaks: 1,
};

const team: Team = {
  members: [
    {
      id: "user-owner",
      email: "owner@example.com",
      name: "Workspace Owner",
      role: "owner",
      joinedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "user-member",
      email: "member@example.com",
      name: "Test Member",
      role: "member",
      joinedAt: "2026-01-02T00:00:00.000Z",
    },
  ],
  invites: [
    {
      id: "inv-1",
      email: "new@example.com",
      role: "member",
      createdAt: "2026-05-01T00:00:00.000Z",
      expiresAt: "2026-05-08T00:00:00.000Z",
    },
  ],
};

const routes = (id: string) => ({
  "GET /org/members": team,
  [`GET /assets/${id}/holdings`]: holdings,
  [`GET /assets/${id}/events`]: [
    {
      id: "ev1",
      kind: "transfer",
      ledger: 240,
      closedAt: "2026-05-30T12:00:00.000Z",
      txHash: TX,
      from: HOLDER_1,
      to: HOLDER_2,
      units: "250000000",
      authorized: null,
    },
    {
      id: "ev2",
      kind: "mint",
      ledger: 120,
      closedAt: "2026-05-01T12:00:00.000Z",
      txHash: TX,
      from: null,
      to: HOLDER_1,
      units: "1000000000",
      authorized: null,
    },
  ],
  [`GET /assets/${id}/actions`]: [action],
  [`GET /assets/${id}/controls`]: controls,
  [`GET /assets/${id}/reconciliations`]: [
    { id: 7, asOf: run.asOf, createdAt: run.createdAt, status: "breaks", openBreaks: 1 },
  ],
  [`GET /assets/${id}/registers`]: [
    {
      id: 3,
      asOf: run.asOf,
      source: "register-2026-06-01.csv",
      sha256: "cd".repeat(32),
      positions: 1,
      issues: [],
      importedBy: "Workspace Owner",
      importedAt: run.createdAt,
    },
  ],
  "GET /reconciliations/7": run,
});

/**
 * Defects that are known and tracked, by rule id, with how many elements each affects on the screen.
 * `expectNoViolations` fails when the count changes, so an entry is removed in the same change that
 * fixes the defect and a new occurrence is not hidden behind an old one.
 */
const emptyTh = (count: number): Record<string, KnownViolation> => ({
  "empty-table-header": {
    issue: "The trailing button column has a bare <th>. Tracked in https://github.com/useconcord/concord/issues/137",
    count,
  },
});

const ROLELESS_SKELETON: Record<string, KnownViolation> = {
  "aria-prohibited-attr": {
    issue:
      "The loading skeleton puts aria-label on a div with no role. Tracked in https://github.com/useconcord/concord/issues/136",
    count: 1,
  },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("accessibility: sign-in and sign-up", () => {
  it("sign-in, with Google and a sign-up code", async () => {
    const { container } = render(<SignIn />);
    await screen.findByRole("button", { name: "Sign in" });
    await expectNoViolations(container);
  });

  it("sign-in, showing an error", async () => {
    const { container } = render(<SignIn error="The email or password is wrong." />);
    await screen.findByText("The email or password is wrong.");
    await expectNoViolations(container);
  });

  it("sign-up, with a sign-up code field", async () => {
    const { container } = render(<SignUp />);
    await screen.findByRole("button", { name: "Create workspace" });
    await expectNoViolations(container);
  });
});

describe("accessibility: overview", () => {
  it("lists the watched assets", async () => {
    mockApi({});
    const { container } = render(<Overview assets={[ready, indexing]} network="mainnet" onChange={() => {}} />);
    await screen.findByText("Example Bond 2030");
    await expectNoViolations(container);
  });

  it("with nothing watched yet", async () => {
    mockApi({});
    const { container } = render(<Overview assets={[]} network="mainnet" onChange={() => {}} />);
    await screen.findByText(/Nothing is being watched/);
    await expectNoViolations(container);
  });

  it("with the watch form open", async () => {
    mockApi({ "GET /lookup": [] });
    const { container } = render(<Overview assets={[ready]} network="mainnet" onChange={() => {}} />);
    await userEvent.click(screen.getByRole("button", { name: "Watch asset" }));
    await screen.findByRole("button", { name: "Cancel" });
    await expectNoViolations(container);
  });
});

describe("accessibility: asset tabs", () => {
  it("holdings", async () => {
    mockApi(routes(ready.id));
    const { container } = render(<HoldingsTab asset={ready} />);
    await screen.findByText(/Units outstanding/);
    await expectNoViolations(container);
  });

  it("events", async () => {
    mockApi(routes(ready.id));
    const { container } = render(<Events asset={ready} />);
    await screen.findAllByText(/transfer/i);
    await expectNoViolations(container);
  });

  it("corporate actions", async () => {
    mockApi(routes(ready.id));
    const { container } = render(<Actions asset={ready} assets={[ready, indexing]} onChange={() => {}} />);
    await screen.findAllByText("Q2 coupon");
    await expectNoViolations(container, { known: emptyTh(1) });
  });

  it("controls", async () => {
    mockApi(routes(ready.id));
    const { container } = render(<ControlsTab asset={ready} onChange={() => {}} />);
    await screen.findByText("INS-1");
    await expectNoViolations(container, { known: emptyTh(1) });
  });

  it("reconciliation, with a run and its breaks", async () => {
    mockApi(routes(ready.id));
    const { container } = render(<Reconciliation asset={ready} onChange={() => {}} />);
    await screen.findByText("Quantity mismatch");
    await expectNoViolations(container, { known: emptyTh(2) });
  });

  it("export", async () => {
    mockApi(routes(ready.id));
    const { container } = render(<Export asset={ready} />);
    await screen.findByLabelText(/Period from/);
    await expectNoViolations(container);
  });
});

describe("accessibility: settings and the break table", () => {
  it("settings", async () => {
    mockApi(routes(ready.id));
    const { container } = render(<Settings query={new URLSearchParams()} />);
    await screen.findByText("member@example.com");
    await expectNoViolations(container, { known: emptyTh(2) });
  });

  it("settings, after an invitation link is created", async () => {
    mockApi({
      ...routes(ready.id),
      "POST /org/invites": { email: "new.hire@example.com", link: "https://concord.example/#/invite/abc123" },
    });
    const { container } = render(<Settings query={new URLSearchParams()} />);
    await screen.findByText("member@example.com");
    await userEvent.type(screen.getByLabelText("Invite by email"), "new.hire@example.com");
    await userEvent.click(screen.getByRole("button", { name: "Create invitation" }));
    await screen.findByLabelText("Invitation link");
    await expectNoViolations(container, { known: emptyTh(2) });
  });

  it("the break table with a sign-off row expanded", async () => {
    mockApi({});
    const { container } = render(<BreakTable assetId={ready.id} breaks={breaks} onChange={() => {}} />);
    await userEvent.click(screen.getAllByRole("button", { name: "Review" })[0] as HTMLElement);
    await screen.findByLabelText(/^Note/);
    await expectNoViolations(container, { known: emptyTh(1) });
  });
});

describe("accessibility: loading state", () => {
  it("the skeleton shown while a tab loads", async () => {
    const { container } = render(<Skeleton rows={4} />);
    await expectNoViolations(container, { known: ROLELESS_SKELETON });
  });
});

describe("the helper", () => {
  it("finds nothing in a well-formed page", async () => {
    const { container } = render(
      <main>
        <h1>Title</h1>
        <label>
          Name <input />
        </label>
      </main>,
    );
    const { blocking, excused, changed } = await findViolations(container);
    expect(blocking).toEqual([]);
    expect(excused).toEqual([]);
    expect(changed).toEqual([]);
  });
});
