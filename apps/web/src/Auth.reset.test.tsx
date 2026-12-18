import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "./api";
import { Reset } from "./Auth";
import { mockApi, type MockApi } from "./test/mockApi";

/**
 * A tiny stand-in for the session: `adopt` stores the account and tells every mounted component,
 * as the real provider does, so the page can see `me` appear after a successful reset.
 */
const store = vi.hoisted(() => ({
  me: undefined as unknown,
  listeners: new Set<() => void>(),
  adopt: undefined as unknown as (next?: unknown) => Promise<void>,
}));

vi.mock("./session", async () => {
  const { useSyncExternalStore } = await import("react");
  store.adopt = async (next) => {
    store.me = next ?? undefined;
    for (const notify of store.listeners) notify();
  };
  const subscribe = (notify: () => void) => {
    store.listeners.add(notify);
    return () => void store.listeners.delete(notify);
  };
  const config = { google: false, signup: "open", ephemeral: false };
  return {
    useSession: () => ({ config, me: useSyncExternalStore(subscribe, () => store.me), adopt: store.adopt }),
  };
});

const TOKEN = "rt_9f3a7c51d2e84b60a1c7";
const me = {
  user: { id: "u1", email: "ada@example.com", name: "Ada", hasPassword: true, hasGoogle: false },
  org: { id: "o1", name: "Ada's workspace" },
  role: "owner",
  orgs: [{ id: "o1", name: "Ada's workspace", role: "owner" }],
} as unknown as Me;

let mock: MockApi | undefined;
const sent = () => mock?.calls ?? [];

beforeEach(() => {
  store.me = undefined;
  mock = undefined;
  window.location.hash = `#/reset/${TOKEN}`;
});

afterEach(() => {
  mock?.cleanup();
  vi.unstubAllGlobals();
});

const field = () => screen.getByLabelText("New password");
const submit = () => screen.getByRole("button", { name: /^(Set password and sign in|Saving)$/ });

describe("Reset page: the form", () => {
  it("asks for a new password of at least ten characters and counts what is missing", async () => {
    render(<Reset token={TOKEN} />);
    expect(screen.getByRole("heading", { level: 1, name: "Set a new password" })).toBeInTheDocument();
    expect(field()).toHaveAttribute("minlength", "10");
    expect(field()).toHaveAttribute("autocomplete", "new-password");
    expect(field()).toBeRequired();
    await userEvent.setup().type(field(), "short");
    expect(screen.getByText("5 more characters needed.")).toBeInTheDocument();
  });

  it("leaves the length check to the browser: a short password is flagged, and a form submitted with it carries minlength", async () => {
    render(<Reset token={TOKEN} />);
    await userEvent.setup().type(field(), "short");
    // The browser refuses to submit a field shorter than its minlength. jsdom does not apply that
    // check to typed text, so what can be asserted here is that the page asks for it, and says so.
    expect(field()).toHaveAttribute("minlength", "10");
    expect(field().closest("form")).not.toHaveAttribute("novalidate");
    expect(screen.getByText("5 more characters needed.")).toBeInTheDocument();
    await userEvent.setup().type(field(), "-and-more");
    expect(screen.queryByText(/more characters needed/)).not.toBeInTheDocument();
  });

  it("makes no request for an empty password", async () => {
    mock = mockApi({ "POST /auth/reset": me });
    render(<Reset token={TOKEN} />);
    await userEvent.setup().click(submit());
    expect(sent()).toHaveLength(0);
  });
});

describe("Reset page: a good link", () => {
  it("sends the token and the password, then leaves the spent link once the account is signed in", async () => {
    mock = mockApi({ "POST /auth/reset": me });
    render(<Reset token={TOKEN} />);
    const user = userEvent.setup();
    await user.type(field(), "a long new password");
    await user.click(submit());

    await waitFor(() => expect(window.location.hash).toBe("#/"));
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      method: "POST",
      path: "/auth/reset",
      body: { token: TOKEN, password: "a long new password" },
    });
    expect(store.me).toEqual(me);
  });

  it("reads 'Saving' and is disabled while the request is out, and stays on the link until it is done", async () => {
    let answer!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      answer = resolve;
    });
    mock = mockApi({ "POST /auth/reset": () => pending });
    render(<Reset token={TOKEN} />);
    const user = userEvent.setup();
    await user.type(field(), "a long new password");
    await user.click(submit());

    await waitFor(() => expect(submit()).toHaveTextContent("Saving"));
    expect(submit()).toBeDisabled();
    expect(window.location.hash).toBe(`#/reset/${TOKEN}`);

    answer(me);
    await waitFor(() => expect(window.location.hash).toBe("#/"));
  });

  it("stays on the link when it opens with nothing typed, even if an account is already in the session", () => {
    store.me = me;
    mock = mockApi({ "POST /auth/reset": me });
    render(<Reset token={TOKEN} />);
    expect(window.location.hash).toBe(`#/reset/${TOKEN}`);
  });
});

describe("Reset page: a bad link", () => {
  it("shows the server's message and stays on the link, ready for another try", async () => {
    mock = mockApi({
      "POST /auth/reset": { handler: () => ({ error: "This reset link has expired or was already used." }), status: 400 },
    });
    render(<Reset token={TOKEN} />);
    const user = userEvent.setup();
    await user.type(field(), "a long new password");
    await user.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent("This reset link has expired or was already used.");
    expect(window.location.hash).toBe(`#/reset/${TOKEN}`);
    expect(store.me).toBeUndefined();
    expect(submit()).toBeEnabled();
    expect(field()).toHaveValue("a long new password");
  });
});

describe("Reset page: the token", () => {
  it("never appears in the page's text, fields or markup", async () => {
    mock = mockApi({
      "POST /auth/reset": { handler: () => ({ error: "This reset link has expired or was already used." }), status: 400 },
    });
    const { container } = render(<Reset token={TOKEN} />);
    const user = userEvent.setup();
    const leaks = () => [
      document.body.textContent ?? "",
      container.innerHTML,
      ...[...document.querySelectorAll("input, textarea")].map((e) => (e as HTMLInputElement).value),
    ].filter((text) => text.includes(TOKEN));

    expect(leaks()).toEqual([]);
    await user.type(field(), "a long new password");
    await user.click(submit());
    await screen.findByRole("alert");
    expect(leaks()).toEqual([]);
  });
});
