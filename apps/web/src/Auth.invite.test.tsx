import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "./api";
import { Invite } from "./Auth";
import { mockApi, type MockApi } from "./test/mockApi";

/** The parts of the session the invitation page reads. `me` is whoever is signed in right now. */
const { session, adopt, signOut } = vi.hoisted(() => {
  const adopt = vi.fn();
  const signOut = vi.fn();
  return {
    adopt,
    signOut,
    session: {
      config: { google: false, ephemeral: false, signup: "open" },
      me: null as unknown,
      adopt,
      signOut,
    },
  };
});

vi.mock("./session", () => ({
  useSession: () => session,
}));

const TOKEN = "inv_8c41d0b7e2";

const invite = (over: Partial<{ org: string; email: string; role: "owner" | "member"; hasAccount: boolean }> = {}) => ({
  org: "Acme Fund",
  email: "ada@example.com",
  role: "member" as const,
  hasAccount: false,
  ...over,
});

const meAs = (email: string) =>
  ({
    user: { id: "u9", email, name: "Someone", hasPassword: true, hasGoogle: false },
    org: { id: "o9", name: "Other workspace" },
    role: "member",
    orgs: [{ id: "o9", name: "Other workspace", role: "member" }],
  }) as unknown as Me;

const joined = meAs("ada@example.com");

let mock: MockApi | undefined;
const sent = () => mock?.calls ?? [];
const sentTo = (path: string) => sent().filter((c) => c.path === path);

beforeEach(() => {
  mock = undefined;
  session.me = null;
  session.config.google = false;
  session.config.ephemeral = false;
  adopt.mockReset();
  signOut.mockReset();
  location.hash = `#/invite/${TOKEN}`;
});

afterEach(() => {
  mock?.cleanup();
  vi.unstubAllGlobals();
});

/** Opens the page and waits for the lookup to settle. */
async function open(routes: Parameters<typeof mockApi>[0], props: { token?: string } = {}) {
  mock = mockApi(routes);
  const view = render(<Invite token={props.token ?? TOKEN} />);
  await waitFor(() => expect(screen.queryByLabelText("Loading")).toBeNull());
  return view;
}

const lookup = (data: object, status?: number): Parameters<typeof mockApi>[0] => ({
  "POST /auth/invites/lookup": status ? { handler: () => data, status } : data,
});

describe("Invite: looking the invitation up", () => {
  it("shows a placeholder, and asks about the token it was given", async () => {
    let release: (value: unknown) => void = () => undefined;
    mock = mockApi({ "POST /auth/invites/lookup": () => new Promise((resolve) => (release = resolve)) });
    render(<Invite token={TOKEN} />);

    expect(screen.getByRole("heading", { name: "Invitation" })).toBeInTheDocument();
    expect(screen.getByLabelText("Loading")).toBeInTheDocument();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ method: "POST", path: "/auth/invites/lookup", body: { token: TOKEN } });

    release(invite());
    expect(await screen.findByRole("heading", { name: "Join Acme Fund" })).toBeInTheDocument();
  });

  it("looks up again when the token changes", async () => {
    const view = await open(lookup(invite()));
    expect(sentTo("/auth/invites/lookup")).toHaveLength(1);
    view.rerender(<Invite token="inv_other" />);
    await waitFor(() => expect(sentTo("/auth/invites/lookup")).toHaveLength(2));
    expect(sentTo("/auth/invites/lookup")[1]?.body).toEqual({ token: "inv_other" });
  });

  it("shows the failure, not the previous invitation, when a later lookup fails", async () => {
    const view = await open(lookup(invite()));
    expect(screen.getByRole("heading", { name: "Join Acme Fund" })).toBeInTheDocument();

    mock?.cleanup();
    mock = mockApi(lookup({ error: "This invitation has expired." }, 400));
    view.rerender(<Invite token="inv_expired" />);

    expect(await screen.findByRole("alert")).toHaveTextContent("This invitation has expired.");
    expect(screen.queryByRole("button", { name: "Join workspace" })).toBeNull();
    expect(screen.queryByLabelText(/^Your name/)).toBeNull();
  });

  it("says who invited you, to what, as what, and at which address", async () => {
    await open(lookup(invite({ role: "member" })));
    expect(screen.getByText("You have been invited to Acme Fund as a member, at ada@example.com.")).toBeInTheDocument();
  });

  it("says an owner is an owner", async () => {
    await open(lookup(invite({ role: "owner" })));
    expect(screen.getByText("You have been invited to Acme Fund as an owner, at ada@example.com.")).toBeInTheDocument();
  });
});

describe("Invite: an invitation that does not work", () => {
  it("shows the server's reason and a way back, and nothing to accept", async () => {
    await open(lookup({ error: "This invitation has expired." }, 400));
    expect(screen.getByRole("heading", { name: "Invitation" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("This invitation has expired.");
    expect(screen.getByRole("link", { name: "Back to Concord" })).toHaveAttribute("href", "#/");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(sentTo("/auth/invites/accept")).toHaveLength(0);
  });

  it("falls back to a plain message when the server gives no reason", async () => {
    await open(lookup({}, 404));
    expect(screen.getByRole("alert")).toHaveTextContent("Request failed (404)");
    expect(screen.getByRole("link", { name: "Back to Concord" })).toBeInTheDocument();
  });

  it("asks for a new invitation when the lookup returns nothing at all", async () => {
    await open({ "POST /auth/invites/lookup": { handler: () => null } });
    expect(screen.getByRole("alert")).toHaveTextContent("This invitation is no longer valid. Ask for a new one.");
    expect(screen.getByRole("link", { name: "Back to Concord" })).toBeInTheDocument();
  });

  it("is the same page for someone who is signed in", async () => {
    session.me = joined;
    await open(lookup({ error: "This invitation has expired." }, 400));
    expect(screen.getByRole("alert")).toHaveTextContent("This invitation has expired.");
    expect(screen.queryByRole("button", { name: "Join workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });
});

describe("Invite: a new person", () => {
  const routes = { ...lookup(invite()), "POST /auth/invites/accept": joined };

  it("asks for a name and a new password, both required", async () => {
    await open(routes);
    const name = screen.getByLabelText(/^Your name/);
    expect(name).toBeRequired();
    expect(name).toHaveAttribute("maxlength", "80");
    expect(name).toHaveAttribute("autocomplete", "name");
    const password = screen.getByLabelText("Choose a password");
    expect(password).toBeRequired();
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("minlength", "10");
    expect(password).toHaveAttribute("autocomplete", "new-password");
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.getByRole("button", { name: "Join workspace" })).toBeEnabled();
  });

  it("posts the token, the name and the password, then goes home", async () => {
    await open(routes);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Your name/), "Ada Lovelace");
    await user.type(screen.getByLabelText("Choose a password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Join workspace" }));

    await waitFor(() => expect(adopt).toHaveBeenCalledWith(joined));
    expect(sentTo("/auth/invites/accept")).toHaveLength(1);
    expect(sentTo("/auth/invites/accept")[0]).toMatchObject({ method: "POST" });
    expect(sentTo("/auth/invites/accept")[0]?.body).toEqual({
      token: TOKEN,
      name: "Ada Lovelace",
      password: "correct horse battery",
    });
    await waitFor(() => expect(location.hash).toBe("#/"));
  });

  it("handles the submit itself, so the page does not reload", async () => {
    await open(routes);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Your name/), "Ada Lovelace");
    await user.type(screen.getByLabelText("Choose a password"), "correct horse battery");
    const form = screen.getByLabelText("Choose a password").closest("form") as HTMLFormElement;
    // `fireEvent` returns false when the handler called preventDefault.
    expect(fireEvent.submit(form)).toBe(false);
    await waitFor(() => expect(adopt).toHaveBeenCalledWith(joined));
  });

  it("sends nothing until both are filled in", async () => {
    await open(routes);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Join workspace" }));
    await user.type(screen.getByLabelText(/^Your name/), "Ada Lovelace");
    await user.click(screen.getByRole("button", { name: "Join workspace" }));
    expect(sentTo("/auth/invites/accept")).toHaveLength(0);
    expect(location.hash).toBe(`#/invite/${TOKEN}`);
  });

  it("stays on the page, with what was typed, when the server refuses", async () => {
    await open({
      ...lookup(invite()),
      "POST /auth/invites/accept": { handler: () => ({ error: "That invitation was already used." }), status: 409 },
    });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Your name/), "Ada Lovelace");
    await user.type(screen.getByLabelText("Choose a password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Join workspace" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("That invitation was already used.");
    expect(adopt).not.toHaveBeenCalled();
    expect(location.hash).toBe(`#/invite/${TOKEN}`);
    expect(screen.getByLabelText(/^Your name/)).toHaveValue("Ada Lovelace");
    expect(screen.getByRole("button", { name: "Join workspace" })).toBeEnabled();
  });

  it("says Joining, and cannot be sent twice, while the request is out", async () => {
    let release: (value: unknown) => void = () => undefined;
    await open({
      ...lookup(invite()),
      "POST /auth/invites/accept": () => new Promise((resolve) => (release = resolve)),
    });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^Your name/), "Ada Lovelace");
    await user.type(screen.getByLabelText("Choose a password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Join workspace" }));

    expect(await screen.findByRole("button", { name: "Joining" })).toBeDisabled();
    expect(location.hash).toBe(`#/invite/${TOKEN}`);
    release(joined);
    await waitFor(() => expect(location.hash).toBe("#/"));
  });

  it("offers no Google link when Google sign-in is off", async () => {
    await open(routes);
    expect(screen.queryByRole("link", { name: "Join with Google" })).toBeNull();
  });

  it("carries the token to Google percent-encoded", async () => {
    session.config.google = true;
    await open(lookup(invite()), { token: "a+b&c=d/e" });
    expect(screen.getByRole("link", { name: "Join with Google" })).toHaveAttribute(
      "href",
      "/api/auth/google/start?invite=a%2Bb%26c%3Dd%2Fe",
    );
  });
});

describe("Invite: an address that already has an account", () => {
  const routes = {
    ...lookup(invite({ hasAccount: true })),
    "POST /auth/signin": joined,
    "POST /auth/invites/accept": joined,
  };

  it("asks the person to sign in as the invited address, and asks for nothing else", async () => {
    await open(routes);
    expect(screen.getByText("Sign in as ada@example.com to accept.")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toHaveAttribute("autocomplete", "current-password");
    expect(screen.queryByLabelText(/^Your name/)).toBeNull();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  it("signs in as the invited address, not the accept call, and stays for the next step", async () => {
    await open(routes);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitFor(() => expect(adopt).toHaveBeenCalledWith(joined));
    expect(sentTo("/auth/signin")).toHaveLength(1);
    expect(sentTo("/auth/signin")[0]?.body).toEqual({ email: "ada@example.com", password: "correct horse battery" });
    expect(sentTo("/auth/invites/accept")).toHaveLength(0);
    // The invitation waits: once signed in, the page offers Join.
    expect(location.hash).toBe(`#/invite/${TOKEN}`);
  });

  it("says Signing in, and cannot be sent twice, while the request is out", async () => {
    let release: (value: unknown) => void = () => undefined;
    await open({
      ...lookup(invite({ hasAccount: true })),
      "POST /auth/signin": () => new Promise((resolve) => (release = resolve)),
    });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Password"), "correct horse battery");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("button", { name: "Signing in" })).toBeDisabled();
    release(joined);
    await waitFor(() => expect(adopt).toHaveBeenCalledWith(joined));
    expect(sentTo("/auth/signin")).toHaveLength(1);
  });

  it("shows why a sign-in failed and keeps the password", async () => {
    await open({
      ...lookup(invite({ hasAccount: true })),
      "POST /auth/signin": { handler: () => ({ error: "Wrong email or password." }), status: 401 },
    });
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Password"), "not the password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password.");
    expect(adopt).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Password")).toHaveValue("not the password");
  });

  it("carries the encoded token to Google", async () => {
    session.config.google = true;
    await open(lookup(invite({ hasAccount: true })), { token: "a+b&c" });
    expect(screen.getByRole("link", { name: "Continue with Google" })).toHaveAttribute(
      "href",
      "/api/auth/google/start?invite=a%2Bb%26c",
    );
  });
});

describe("Invite: signed in as someone else", () => {
  const routes = { ...lookup(invite()), "POST /auth/invites/accept": joined };

  it("says whose account this is and whose it should be, and offers to sign out", async () => {
    session.me = meAs("bob@example.com");
    await open(routes);
    expect(screen.getByRole("heading", { name: "Join Acme Fund" })).toBeInTheDocument();
    expect(
      screen.getByText(
        "You are signed in as bob@example.com. This invitation is for ada@example.com; sign out and use that account to accept it.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join workspace" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByLabelText("Password")).toBeNull();
  });

  it("signs out, and only signs out, when asked", async () => {
    session.me = meAs("bob@example.com");
    await open(routes);
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(sentTo("/auth/invites/accept")).toHaveLength(0);
    expect(adopt).not.toHaveBeenCalled();
    expect(location.hash).toBe(`#/invite/${TOKEN}`);
  });

  it("is the same for an address that already has an account", async () => {
    session.me = meAs("bob@example.com");
    await open({ ...lookup(invite({ hasAccount: true })), "POST /auth/invites/accept": joined });
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByText(/Sign in as/)).toBeNull();
  });

  it("is not fooled when the signed-in address is the start of the invited one", async () => {
    session.me = meAs("ada@example.com");
    await open({ ...routes, ...lookup(invite({ email: "ada@example.com.au" })) });
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join workspace" })).toBeNull();
  });

  it("is not fooled by an address that only starts the same", async () => {
    session.me = meAs("ada@example.com.au");
    await open(routes);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join workspace" })).toBeNull();
  });
});

describe("Invite: signed in as the invited person", () => {
  const routes = { ...lookup(invite()), "POST /auth/invites/accept": joined };

  it("offers to join, with no form", async () => {
    session.me = joined;
    await open(routes);
    expect(screen.getByRole("heading", { name: "Join Acme Fund" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join workspace" })).toBeEnabled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("posts the token and nothing else, then goes home", async () => {
    session.me = joined;
    await open(routes);
    await userEvent.click(screen.getByRole("button", { name: "Join workspace" }));

    await waitFor(() => expect(adopt).toHaveBeenCalledWith(joined));
    expect(sentTo("/auth/invites/accept")).toHaveLength(1);
    expect(sentTo("/auth/invites/accept")[0]?.body).toEqual({ token: TOKEN });
    await waitFor(() => expect(location.hash).toBe("#/"));
  });

  it("joins an address that has an account, too", async () => {
    session.me = joined;
    await open({ ...lookup(invite({ hasAccount: true })), "POST /auth/invites/accept": joined });
    expect(screen.queryByText(/Sign in as/)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Join workspace" }));
    await waitFor(() => expect(location.hash).toBe("#/"));
    expect(sentTo("/auth/signin")).toHaveLength(0);
  });

  it.each([
    ["ADA@EXAMPLE.COM", "ada@example.com"],
    ["ada@example.com", "Ada@Example.COM"],
    ["Ada@Example.com", "aDA@eXAMPLE.com"],
  ])("matches %s with %s regardless of case", async (signedIn, invited) => {
    session.me = meAs(signedIn);
    await open({ ...lookup(invite({ email: invited })), "POST /auth/invites/accept": joined });
    expect(screen.getByRole("button", { name: "Join workspace" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    // The invited address is shown as the server wrote it.
    expect(
      screen.getByText(new RegExp(`at ${invited.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.$`)),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Join workspace" }));
    await waitFor(() => expect(location.hash).toBe("#/"));
    expect(sentTo("/auth/invites/accept")[0]?.body).toEqual({ token: TOKEN });
  });

  it("stays put, and says why, when the server refuses", async () => {
    session.me = joined;
    await open({
      ...lookup(invite()),
      "POST /auth/invites/accept": { handler: () => ({ error: "This workspace is full." }), status: 403 },
    });
    await userEvent.click(screen.getByRole("button", { name: "Join workspace" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("This workspace is full.");
    expect(adopt).not.toHaveBeenCalled();
    expect(location.hash).toBe(`#/invite/${TOKEN}`);
    expect(screen.getByRole("button", { name: "Join workspace" })).toBeEnabled();
  });

  it("cannot be sent twice while the request is out", async () => {
    session.me = joined;
    let release: (value: unknown) => void = () => undefined;
    await open({
      ...lookup(invite()),
      "POST /auth/invites/accept": () => new Promise((resolve) => (release = resolve)),
    });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Join workspace" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Join workspace" })).toBeDisabled());
    await user.click(screen.getByRole("button", { name: "Join workspace" }));
    expect(sentTo("/auth/invites/accept")).toHaveLength(1);
    release(joined);
    await waitFor(() => expect(location.hash).toBe("#/"));
  });
});
