import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me, Role, Team } from "./api";
import { Settings } from "./Settings";
import { mockApi, type MockApi } from "./test/mockApi";

const { session } = vi.hoisted(() => ({
  session: { me: null as unknown, adopt: undefined as unknown },
}));

vi.mock("./session", () => ({
  useMe: () => session.me,
  useSession: () => ({ config: { google: false }, me: session.me, adopt: session.adopt }),
}));

const SELF = "u-self";

const member = (id: string, name: string, role: Role, joined = "2026-01-05") => ({
  id,
  name,
  email: `${name.split(" ")[0]!.toLowerCase()}@example.com`,
  role,
  joinedAt: `${joined}T08:00:00.000Z`,
});

const invite = (id: string, email: string, role: Role) => ({
  id,
  email,
  role,
  createdAt: "2026-12-10T10:00:00.000Z",
  expiresAt: "2026-12-17T10:00:00.000Z",
});

const roster = (invites: Team["invites"] = []): Team => ({
  members: [
    { ...member(SELF, "Amara Okafor", "owner"), email: "amara@example.com" },
    member("u-owner2", "Tomas Weber", "owner", "2026-02-11"),
    member("u-member", "Lucia Ferreira", "member", "2026-03-20"),
  ],
  invites,
});

const me = (role: Role, orgs = 1): Me => ({
  user: { id: SELF, email: "amara@example.com", name: "Amara Okafor", hasPassword: true, hasGoogle: false },
  org: { id: "org-1", name: "Northgate Registry" },
  role,
  orgs: [
    { id: "org-1", name: "Northgate Registry", role },
    ...(orgs > 1 ? [{ id: "org-2", name: "Harbour Transfer Agents", role: "member" as Role }] : []),
  ],
});

/** The team section only: the account section above it also prints the signed-in user's name. */
const teamSection = () => screen.getByRole("heading", { name: "Team" }).closest("section")!;

/** Every request the page made, as "METHOD /path". */
const requests = (mock: MockApi) => mock.calls.map((c) => `${c.method} ${c.path}`);

describe("Settings team table", () => {
  let mock: MockApi;
  let team: Team;
  let adopt: ReturnType<typeof vi.fn>;

  const routes = (extra: Record<string, unknown> = {}) => ({
    "GET /org/members": () => team,
    "GET /auth/sessions": () => [],
    ...extra,
  });

  const open = async (role: Role, options: { orgs?: number; invites?: Team["invites"] } = {}) => {
    session.me = me(role, options.orgs ?? 1);
    team = roster(options.invites ?? []);
    const view = render(<Settings query={new URLSearchParams()} />);
    await screen.findByText("Lucia Ferreira");
    return view;
  };

  beforeEach(() => {
    adopt = vi.fn(async () => {});
    session.adopt = adopt;
  });
  afterEach(() => mock.cleanup());

  describe("as an owner", () => {
    it("offers a role select and Remove for every other member, and neither for themselves", async () => {
      mock = mockApi(routes());
      await open("owner");
      expect(screen.getByRole("combobox", { name: "Role of Tomas Weber" })).toHaveValue("owner");
      expect(screen.getByRole("combobox", { name: "Role of Lucia Ferreira" })).toHaveValue("member");
      expect(screen.queryByRole("combobox", { name: "Role of Amara Okafor" })).not.toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(2);

      const own = within(teamSection()).getByText("Amara Okafor").closest("tr")!;
      expect(within(own).getByText("you")).toBeInTheDocument();
      expect(within(own).getByText("owner")).toBeInTheDocument();
      expect(within(own).queryByRole("button")).not.toBeInTheDocument();
      expect(within(own).queryByRole("combobox")).not.toBeInTheDocument();
    });

    it("shows the pending invitations and the invite form", async () => {
      mock = mockApi(routes());
      await open("owner", { invites: [invite("inv-1", "dmitri@example.com", "member"), invite("inv-2", "sana@example.com", "owner")] });
      expect(screen.getByText("Invitation pending")).toBeInTheDocument();
      const first = screen.getByText("dmitri@example.com").closest("tr")!;
      expect(within(first).getByText("member")).toBeInTheDocument();
      expect(within(first).getByText("2026-12-17 10:00:00 UTC")).toBeInTheDocument();
      expect(within(screen.getByText("sana@example.com").closest("tr")!).getByText("owner")).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Withdraw" })).toHaveLength(2);
      expect(screen.getByLabelText("Invite by email")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Create invitation" })).toBeInTheDocument();
    });

    it("leaves out the invitations table when nothing is pending, but keeps the invite form", async () => {
      mock = mockApi(routes());
      await open("owner");
      expect(screen.queryByText("Invitation pending")).not.toBeInTheDocument();
      expect(screen.getByLabelText("Invite by email")).toBeInTheDocument();
    });

    it("sends PATCH with the new role and reloads the team", async () => {
      const user = userEvent.setup();
      mock = mockApi(
        routes({
          "PATCH /org/members/u-member": () => {
            team = { ...team, members: team.members.map((m) => (m.id === "u-member" ? { ...m, role: "owner" as Role } : m)) };
            return {};
          },
        }),
      );
      await open("owner");
      expect(requests(mock).filter((r) => r === "GET /org/members")).toHaveLength(1);

      await user.selectOptions(screen.getByRole("combobox", { name: "Role of Lucia Ferreira" }), "owner");

      await waitFor(() => expect(requests(mock).filter((r) => r === "GET /org/members")).toHaveLength(2));
      const patch = mock.calls.find((c) => c.method === "PATCH");
      expect(patch?.path).toBe("/org/members/u-member");
      expect(patch?.body).toEqual({ role: "owner" });
      await waitFor(() => expect(screen.getByRole("combobox", { name: "Role of Lucia Ferreira" })).toHaveValue("owner"));
    });

    it("sends member when an owner is demoted", async () => {
      const user = userEvent.setup();
      mock = mockApi(routes({ "PATCH /org/members/u-owner2": {} }));
      await open("owner");
      await user.selectOptions(screen.getByRole("combobox", { name: "Role of Tomas Weber" }), "member");
      await waitFor(() => expect(mock.calls.some((c) => c.method === "PATCH")).toBe(true));
      expect(mock.calls.find((c) => c.method === "PATCH")?.body).toEqual({ role: "member" });
    });

    it("shows the server's refusal in an alert and does not reload or change the role", async () => {
      const user = userEvent.setup();
      mock = mockApi(
        routes({
          "PATCH /org/members/u-owner2": { handler: () => ({ error: "A workspace needs an owner." }), status: 409 },
        }),
      );
      await open("owner");
      await user.selectOptions(screen.getByRole("combobox", { name: "Role of Tomas Weber" }), "member");

      expect(await screen.findByRole("alert")).toHaveTextContent("A workspace needs an owner.");
      expect(requests(mock).filter((r) => r === "GET /org/members")).toHaveLength(1);
      expect(screen.getByRole("combobox", { name: "Role of Tomas Weber" })).toHaveValue("owner");
    });

    it("removes a member only after Confirm, with a DELETE, and reloads", async () => {
      const user = userEvent.setup();
      mock = mockApi(
        routes({
          "DELETE /org/members/u-member": () => {
            team = { ...team, members: team.members.filter((m) => m.id !== "u-member") };
            return {};
          },
        }),
      );
      await open("owner");
      await user.click(within(screen.getByText("Lucia Ferreira").closest("tr")!).getByRole("button", { name: "Remove" }));
      expect(requests(mock)).not.toContain("DELETE /org/members/u-member");
      await user.click(screen.getByRole("button", { name: "Confirm" }));

      await waitFor(() => expect(screen.queryByText("Lucia Ferreira")).not.toBeInTheDocument());
      expect(mock.calls.find((c) => c.method === "DELETE")?.body).toBeUndefined();
      expect(requests(mock).filter((r) => r === "GET /org/members")).toHaveLength(2);
      expect(adopt).not.toHaveBeenCalled();
    });

    it("withdraws an invitation with a DELETE and reloads", async () => {
      const user = userEvent.setup();
      mock = mockApi(
        routes({
          "DELETE /org/invites/inv-1": () => {
            team = { ...team, invites: [] };
            return {};
          },
        }),
      );
      await open("owner", { invites: [invite("inv-1", "dmitri@example.com", "member")] });
      await user.click(screen.getByRole("button", { name: "Withdraw" }));
      await waitFor(() => expect(screen.queryByText("dmitri@example.com")).not.toBeInTheDocument());
      expect(requests(mock)).toContain("DELETE /org/invites/inv-1");
      expect(requests(mock).filter((r) => r === "GET /org/members")).toHaveLength(2);
    });

    it("creates an invitation as a member by default and shows its link once", async () => {
      const user = userEvent.setup();
      mock = mockApi(
        routes({ "POST /org/invites": (body: unknown) => ({ email: (body as { email: string }).email, link: "https://concord.test/#/invite/abc123" }) }),
      );
      await open("owner");
      await user.type(screen.getByLabelText("Invite by email"), "dmitri@example.com");
      await user.click(screen.getByRole("button", { name: "Create invitation" }));

      expect(await screen.findByLabelText("Invitation link")).toHaveValue("https://concord.test/#/invite/abc123");
      expect(mock.calls.find((c) => c.method === "POST")?.body).toEqual({ email: "dmitri@example.com", role: "member" });
      expect(screen.getByText(/Send this link to dmitri@example.com\./)).toBeInTheDocument();
      expect(screen.getByLabelText("Invite by email")).toHaveValue("");
      expect(requests(mock).filter((r) => r === "GET /org/members")).toHaveLength(2);
    });

    it("creates an invitation as an owner when the role is changed", async () => {
      const user = userEvent.setup();
      mock = mockApi(routes({ "POST /org/invites": { email: "sana@example.com", link: "https://concord.test/#/invite/xyz" } }));
      await open("owner");
      await user.type(screen.getByLabelText("Invite by email"), "sana@example.com");
      await user.selectOptions(screen.getByRole("combobox", { name: "Role" }), "owner");
      await user.click(screen.getByRole("button", { name: "Create invitation" }));
      await screen.findByLabelText("Invitation link");
      expect(mock.calls.find((c) => c.method === "POST")?.body).toEqual({ email: "sana@example.com", role: "owner" });
    });

    it("shows the server's refusal of an invitation and keeps the address", async () => {
      const user = userEvent.setup();
      mock = mockApi(
        routes({ "POST /org/invites": { handler: () => ({ error: "That person is already in this workspace." }), status: 409 } }),
      );
      await open("owner");
      await user.type(screen.getByLabelText("Invite by email"), "tomas@example.com");
      await user.click(screen.getByRole("button", { name: "Create invitation" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("That person is already in this workspace.");
      expect(screen.getByLabelText("Invite by email")).toHaveValue("tomas@example.com");
      expect(screen.queryByLabelText("Invitation link")).not.toBeInTheDocument();
    });

    it("can rename and delete the workspace", async () => {
      mock = mockApi(routes());
      await open("owner");
      expect(screen.getByRole("button", { name: "Rename" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Delete workspace" })).toBeInTheDocument();
      expect(screen.queryByText(/you are a member/)).not.toBeInTheDocument();
    });
  });

  describe("as a member", () => {
    it("sees roles as plain text, with no select, no Remove and no one to remove", async () => {
      mock = mockApi(routes());
      await open("member");
      expect(screen.queryByRole("combobox", { name: /^Role of / })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
      const row = screen.getByText("Tomas Weber").closest("tr")!;
      expect(within(row).getByText("owner")).toBeInTheDocument();
      expect(within(row).queryByRole("button")).not.toBeInTheDocument();
    });

    it("has no invite form and no invitations table, even if the server listed invitations", async () => {
      mock = mockApi(routes());
      await open("member", { invites: [invite("inv-1", "dmitri@example.com", "member")] });
      expect(screen.queryByLabelText("Invite by email")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Create invitation" })).not.toBeInTheDocument();
      expect(screen.queryByText("Invitation pending")).not.toBeInTheDocument();
      expect(screen.queryByText("dmitri@example.com")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Withdraw" })).not.toBeInTheDocument();
    });

    it("cannot rename or delete the workspace", async () => {
      mock = mockApi(routes());
      await open("member");
      expect(screen.getByText(/you are a member/)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Rename" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Delete workspace" })).not.toBeInTheDocument();
    });

    it("sends nothing but the team read", async () => {
      mock = mockApi(routes());
      await open("member");
      expect(requests(mock).sort()).toEqual(["GET /auth/sessions", "GET /org/members"]);
    });
  });

  describe("Leave", () => {
    it("is not offered to someone who belongs to one workspace", async () => {
      mock = mockApi(routes());
      await open("member", { orgs: 1 });
      expect(screen.queryByRole("button", { name: "Leave" })).not.toBeInTheDocument();
    });

    it("is offered to a member of two workspaces, on their own row only", async () => {
      mock = mockApi(routes());
      session.me = me("member", 2);
      team = roster();
      render(<Settings query={new URLSearchParams()} />);
      await screen.findByText("Lucia Ferreira");
      const buttons = screen.getAllByRole("button", { name: "Leave" });
      expect(buttons).toHaveLength(1);
      expect(buttons[0]!.closest("tr")).toBe(within(teamSection()).getByText("Amara Okafor").closest("tr"));
    });

    it("is also offered to an owner of two workspaces, next to Remove for the others", async () => {
      mock = mockApi(routes());
      await open("owner", { orgs: 2 });
      expect(screen.getAllByRole("button", { name: "Leave" })).toHaveLength(1);
      expect(screen.getAllByRole("button", { name: "Remove" })).toHaveLength(2);
    });

    it("sends DELETE for the user's own membership, then adopts the session", async () => {
      const user = userEvent.setup();
      mock = mockApi(routes({ [`DELETE /org/members/${SELF}`]: {} }));
      await open("member", { orgs: 2 });
      await user.click(screen.getByRole("button", { name: "Leave" }));
      await waitFor(() => expect(adopt).toHaveBeenCalledTimes(1));
      expect(adopt).toHaveBeenCalledWith();
      expect(requests(mock)).toContain(`DELETE /org/members/${SELF}`);
      expect(requests(mock).filter((r) => r === "GET /org/members")).toHaveLength(1);
    });

    it("shows the server's refusal and does not adopt a new session", async () => {
      const user = userEvent.setup();
      mock = mockApi(
        routes({ [`DELETE /org/members/${SELF}`]: { handler: () => ({ error: "A workspace needs an owner." }), status: 409 } }),
      );
      await open("owner", { orgs: 2 });
      await user.click(screen.getByRole("button", { name: "Leave" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("A workspace needs an owner.");
      expect(adopt).not.toHaveBeenCalled();
    });
  });

  describe("loading", () => {
    it("shows a placeholder, then the table", async () => {
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      session.me = me("owner");
      team = roster();
      mock = mockApi({
        "GET /auth/sessions": () => [],
        "GET /org/members": {
          handler: async () => {
            await gate;
            return team;
          },
        },
      });
      render(<Settings query={new URLSearchParams()} />);
      expect(within(teamSection()).getByLabelText("Loading")).toBeInTheDocument();
      expect(screen.queryByText("Lucia Ferreira")).not.toBeInTheDocument();
      release();
      expect(await screen.findByText("Lucia Ferreira")).toBeInTheDocument();
      expect(within(teamSection()).queryByLabelText("Loading")).not.toBeInTheDocument();
    });

    it("shows the error when the team cannot be read, and no table", async () => {
      session.me = me("owner");
      mock = mockApi({
        "GET /auth/sessions": () => [],
        "GET /org/members": { handler: () => ({ error: "The team could not be read." }), status: 500 },
      });
      render(<Settings query={new URLSearchParams()} />);
      expect(await screen.findByRole("alert")).toHaveTextContent("The team could not be read.");
      expect(screen.queryByRole("table")).not.toBeInTheDocument();
    });
  });
});
