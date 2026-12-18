import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UNAUTHORIZED, type Me } from "./api";
import { SignIn } from "./Auth";
import { mockApi, type MockApi } from "./test/mockApi";

/** What the session says about this server: the sign-in form reads `google` and `signup` from it. */
const { config, adopt } = vi.hoisted(() => ({
  config: { google: false, signup: "open" } as { google: boolean; signup: string },
  adopt: vi.fn(),
}));

vi.mock("./session", () => ({
  useSession: () => ({ config, adopt }),
}));

const me = {
  user: { id: "u1", email: "ada@example.com", name: "Ada", hasPassword: true, hasGoogle: false },
  org: { id: "o1", name: "Ada's workspace" },
  role: "owner",
  orgs: [{ id: "o1", name: "Ada's workspace", role: "owner" }],
} as unknown as Me;

let mock: MockApi | undefined;

/** The calls the stubbed server has seen so far. */
const sent = () => mock?.calls ?? [];

beforeEach(() => {
  mock = undefined;
  config.google = false;
  config.signup = "open";
  adopt.mockReset();
});

afterEach(() => {
  mock?.cleanup();
  vi.unstubAllGlobals();
});

async function fill(email = "ada@example.com", password = "correct horse") {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), email);
  await user.type(screen.getByLabelText("Password"), password);
  return user;
}

const submit = () => screen.getByRole("button", { name: /^Sign(ing)? in$/ });

describe("SignIn: submitting", () => {
  it("posts the email and password to /auth/signin and hands the account to the session", async () => {
    mock = mockApi({ "POST /auth/signin": me });
    render(<SignIn />);
    const user = await fill();
    await user.click(submit());

    await waitFor(() => expect(adopt).toHaveBeenCalledTimes(1));
    expect(adopt).toHaveBeenCalledWith(me);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({
      method: "POST",
      path: "/auth/signin",
      body: { email: "ada@example.com", password: "correct horse" },
    });
  });

  it("sends the password as typed, spaces included", async () => {
    mock = mockApi({ "POST /auth/signin": me });
    render(<SignIn />);
    const user = await fill("ada@example.com", "  two spaces  ");
    await user.click(submit());
    await waitFor(() => expect(adopt).toHaveBeenCalled());
    expect(sent()[0]?.body).toEqual({ email: "ada@example.com", password: "  two spaces  " });
  });

  it("submits from the keyboard with Enter in the password field", async () => {
    mock = mockApi({ "POST /auth/signin": me });
    render(<SignIn />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "ada@example.com");
    await user.type(screen.getByLabelText("Password"), "correct horse{Enter}");
    await waitFor(() => expect(adopt).toHaveBeenCalledWith(me));
  });
});

describe("SignIn: the form itself", () => {
  it("keeps the browser from submitting the form on its own, which would reload the page", async () => {
    mock = mockApi({ "POST /auth/signin": me });
    render(<SignIn />);
    const form = submit().closest("form");
    if (!form) throw new Error("no form");
    // `fireEvent` returns false when a handler called preventDefault().
    expect(fireEvent.submit(form)).toBe(false);
    await waitFor(() => expect(adopt).toHaveBeenCalled());
  });
});

describe("SignIn: while the request is out", () => {
  it("reads 'Signing in' and is disabled until the server answers, then goes back", async () => {
    let answer!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      answer = resolve;
    });
    mock = mockApi({ "POST /auth/signin": () => pending });
    render(<SignIn />);
    const user = await fill();
    expect(submit()).toHaveTextContent("Sign in");
    expect(submit()).toBeEnabled();

    await user.click(submit());
    await waitFor(() => expect(submit()).toHaveTextContent("Signing in"));
    expect(submit()).toBeDisabled();
    expect(submit()).toHaveAttribute("aria-busy", "true");
    expect(adopt).not.toHaveBeenCalled();

    answer(me);
    await waitFor(() => expect(adopt).toHaveBeenCalledWith(me));
    await waitFor(() => expect(submit()).toBeEnabled());
    expect(submit()).toHaveTextContent("Sign in");
    expect(submit()).not.toHaveAttribute("aria-busy");
  });

  it("sends one request even if the form is submitted again while it is out", async () => {
    let answer!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      answer = resolve;
    });
    mock = mockApi({ "POST /auth/signin": () => pending });
    render(<SignIn />);
    const user = await fill();
    await user.click(submit());
    await waitFor(() => expect(submit()).toBeDisabled());
    await user.click(submit());
    expect(sent()).toHaveLength(1);
    answer(me);
    await waitFor(() => expect(adopt).toHaveBeenCalledTimes(1));
  });
});

describe("SignIn: when the server refuses", () => {
  it("shows the server's message in an alert and lets the person try again", async () => {
    mock = mockApi({
      "POST /auth/signin": { handler: () => ({ error: "Wrong email or password." }), status: 401 },
    });
    render(<SignIn />);
    const user = await fill("ada@example.com", "wrong");
    await user.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password.");
    expect(adopt).not.toHaveBeenCalled();
    expect(submit()).toBeEnabled();
    expect(submit()).toHaveTextContent("Sign in");
    // What was typed is still there to correct.
    expect(screen.getByLabelText("Email")).toHaveValue("ada@example.com");
    expect(screen.getByLabelText("Password")).toHaveValue("wrong");
  });

  it("clears the message as soon as the next attempt goes out, and signs in if it works", async () => {
    mock = mockApi({
      "POST /auth/signin": { handler: () => ({ error: "Wrong email or password." }), status: 401 },
    });
    render(<SignIn />);
    const user = await fill();
    await user.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password.");

    let answer!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      answer = resolve;
    });
    mock?.cleanup();
    mock = mockApi({ "POST /auth/signin": () => pending });
    await user.click(submit());
    await waitFor(() => expect(submit()).toBeDisabled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    answer(me);
    await waitFor(() => expect(adopt).toHaveBeenCalledWith(me));
  });

  it("does not take a wrong password for an expired session, which would sign someone else out", async () => {
    mock = mockApi({
      "POST /auth/signin": { handler: () => ({ error: "Wrong email or password." }), status: 401 },
    });
    const expired = vi.fn();
    window.addEventListener(UNAUTHORIZED, expired);
    try {
      render(<SignIn />);
      const user = await fill("ada@example.com", "wrong");
      await user.click(submit());
      expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password.");
      expect(expired).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener(UNAUTHORIZED, expired);
    }
  });

  it("says the server cannot be reached when the request fails outright", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    render(<SignIn />);
    const user = await fill();
    await user.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The Concord server is not reachable. Check your connection and try again.",
    );
    expect(submit()).toBeEnabled();
  });

  it("falls back to a generic message with the status when the server gives no reason", async () => {
    mock = mockApi({ "POST /auth/signin": { handler: () => ({}), status: 503 } });
    render(<SignIn />);
    const user = await fill();
    await user.click(submit());
    expect(await screen.findByRole("alert")).toHaveTextContent("Request failed (503)");
  });
});

describe("SignIn: the error prop (what the address bar reported)", () => {
  it("shows it when the form has no error of its own", () => {
    render(<SignIn error="Google sign-in was cancelled." />);
    expect(screen.getByRole("alert")).toHaveTextContent("Google sign-in was cancelled.");
  });

  it("shows no alert without either", () => {
    render(<SignIn />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("gives way to the form's own error once one happens", async () => {
    mock = mockApi({
      "POST /auth/signin": { handler: () => ({ error: "Wrong email or password." }), status: 401 },
    });
    render(<SignIn error="Google sign-in was cancelled." />);
    const user = await fill();
    await user.click(submit());
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Wrong email or password."));
    expect(screen.queryByText("Google sign-in was cancelled.")).not.toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
});

describe("SignIn: Google", () => {
  it("offers no Google link when the server has not configured it", () => {
    config.google = false;
    render(<SignIn />);
    expect(screen.queryByRole("link", { name: "Continue with Google" })).not.toBeInTheDocument();
  });

  it("offers a Google link to the server's start route when it has", () => {
    config.google = true;
    render(<SignIn />);
    const link = screen.getByRole("link", { name: "Continue with Google" });
    expect(link).toHaveAttribute("href", "/api/auth/google/start");
  });
});

describe("SignIn: the rest of the page", () => {
  it("labels the fields and asks for both", () => {
    render(<SignIn />);
    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    const email = screen.getByLabelText("Email");
    expect(email).toHaveAttribute("type", "email");
    expect(email).toBeRequired();
    expect(email).toHaveAttribute("autocomplete", "email");
    const password = screen.getByLabelText("Password");
    expect(password).toBeRequired();
    expect(password).toHaveAttribute("type", "password");
    expect(password).toHaveAttribute("autocomplete", "current-password");
  });

  it("links to sign-up, and says a code is needed only where the server asks for one", () => {
    config.signup = "open";
    const { unmount } = render(<SignIn />);
    expect(screen.getByRole("link", { name: "Create one" })).toHaveAttribute("href", "#/signup");
    expect(screen.queryByText(/sign-up code/)).not.toBeInTheDocument();
    unmount();

    config.signup = "code";
    render(<SignIn />);
    expect(screen.getByText(/You will need a sign-up code from the operator of this server/)).toBeInTheDocument();
  });
});
