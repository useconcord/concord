import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Me } from "./api";
import { SignUp } from "./Auth";
import { mockApi, type MockApi } from "./test/mockApi";

/** What the session says about this server: the sign-up form reads `signup` and `google` from it. */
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

// The fields with a hint carry it inside their label, so they are found by how the label starts.
const codeField = () => screen.queryByLabelText(/^Sign-up code/);
const nameField = () => screen.getByLabelText(/^Your name/);
const emailField = () => screen.getByLabelText(/^Work email/);
const workspaceField = () => screen.getByLabelText(/^Workspace name/);
const passwordField = () => screen.getByLabelText("Password");
const submit = () => screen.getByRole("button", { name: /^Creat(e workspace|ing)$/ });
const googleLink = () => screen.queryByRole("link", { name: "Sign up with Google" });

async function fillAccount(user = userEvent.setup()) {
  await user.type(nameField(), "Ada Lovelace");
  await user.type(emailField(), "ada@example.com");
  await user.type(workspaceField(), "Analytical Engines");
  await user.type(passwordField(), "correct horse battery");
  return user;
}

describe("SignUp: open sign-up", () => {
  beforeEach(() => {
    config.signup = "open";
  });

  it("has no sign-up code field", () => {
    render(<SignUp />);
    expect(codeField()).toBeNull();
    expect(screen.queryByText("Sign-up code")).toBeNull();
    expect(screen.getAllByRole("textbox")).toHaveLength(3); // name, email, workspace
  });

  it("posts name, email, workspace and password to /auth/signup, with no code", async () => {
    mock = mockApi({ "POST /auth/signup": me });
    render(<SignUp />);
    const user = await fillAccount();
    await user.click(submit());

    await waitFor(() => expect(adopt).toHaveBeenCalledWith(me));
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).toMatchObject({ method: "POST", path: "/auth/signup" });
    expect(sent()[0]?.body).toEqual({
      name: "Ada Lovelace",
      email: "ada@example.com",
      orgName: "Analytical Engines",
      password: "correct horse battery",
    });
    expect(sent()[0]?.body).not.toHaveProperty("code");
  });

  it("points the Google link at the bare start URL", () => {
    config.google = true;
    render(<SignUp />);
    expect(googleLink()).toHaveAttribute("href", "/api/auth/google/start");
  });
});

describe("SignUp: code sign-up", () => {
  beforeEach(() => {
    config.signup = "code";
  });

  it("asks for a sign-up code, first, and requires it", () => {
    render(<SignUp />);
    const field = codeField();
    expect(field).toBeInTheDocument();
    expect(field).toBeRequired();
    expect(field).toHaveAttribute("spellcheck", "false");
    expect(
      screen.getByText("Issued by the operator of this server. Each code opens one workspace."),
    ).toBeInTheDocument();
    const inputs = screen.getAllByRole("textbox");
    expect(inputs).toHaveLength(4);
    expect(inputs[0]).toBe(field);
  });

  it("sends the code trimmed, together with the account", async () => {
    mock = mockApi({ "POST /auth/signup": me });
    render(<SignUp />);
    const user = userEvent.setup();
    await user.type(codeField() as HTMLElement, "  code-7f3a  ");
    await fillAccount(user);
    await user.click(submit());

    await waitFor(() => expect(adopt).toHaveBeenCalledWith(me));
    expect(sent()[0]?.body).toEqual({
      name: "Ada Lovelace",
      email: "ada@example.com",
      orgName: "Analytical Engines",
      password: "correct horse battery",
      code: "code-7f3a",
    });
  });

  it("does not send a code until one has been typed in, because the field is required", async () => {
    mock = mockApi({ "POST /auth/signup": me });
    render(<SignUp />);
    await fillAccount();
    await userEvent.click(submit());
    // jsdom enforces `required`, so the browser would stop the form here.
    expect(codeField()).toBeRequired();
    expect(sent()).toHaveLength(0);
    expect(adopt).not.toHaveBeenCalled();
  });

  it("puts the percent-encoded code on the Google link, so + and & cannot split the query", async () => {
    config.google = true;
    render(<SignUp />);
    await userEvent.type(codeField() as HTMLElement, "a+b&c=d e");
    const href = googleLink()?.getAttribute("href");
    expect(href).toBe("/api/auth/google/start?code=a%2Bb%26c%3Dd%20e");
    // What the server reads back is the code as typed.
    const query = new URL(href ?? "", "http://localhost").searchParams;
    expect([...query.keys()]).toEqual(["code"]);
    expect(query.get("code")).toBe("a+b&c=d e");
  });

  it("trims the code before it is encoded", async () => {
    config.google = true;
    render(<SignUp />);
    await userEvent.type(codeField() as HTMLElement, "  x+y  ");
    expect(googleLink()).toHaveAttribute("href", "/api/auth/google/start?code=x%2By");
  });

  it("follows the code as it is typed and drops the query when it is cleared", async () => {
    config.google = true;
    render(<SignUp />);
    const user = userEvent.setup();
    const field = codeField() as HTMLElement;
    expect(googleLink()).toHaveAttribute("href", "/api/auth/google/start");
    await user.type(field, "ab");
    expect(googleLink()).toHaveAttribute("href", "/api/auth/google/start?code=ab");
    await user.clear(field);
    expect(googleLink()).toHaveAttribute("href", "/api/auth/google/start");
  });

  it("adds no query for a code that is only spaces", async () => {
    config.google = true;
    render(<SignUp />);
    await userEvent.type(codeField() as HTMLElement, "   ");
    expect(googleLink()).toHaveAttribute("href", "/api/auth/google/start");
  });
});

describe("SignUp: the Google link", () => {
  it.each(["open", "code"])("is not shown when Google sign-in is off (%s)", (signup) => {
    config.signup = signup;
    config.google = false;
    render(<SignUp />);
    expect(googleLink()).toBeNull();
    expect(screen.queryByText("or")).toBeNull();
  });

  it("is shown, after the submit button, when it is on", () => {
    config.google = true;
    render(<SignUp />);
    expect(screen.getByText("or")).toBeInTheDocument();
    const link = googleLink() as HTMLElement;
    expect(submit().compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("SignUp: fields and limits", () => {
  it("limits the name and the workspace name to 80 characters", () => {
    render(<SignUp />);
    expect(nameField()).toHaveAttribute("maxlength", "80");
    expect(workspaceField()).toHaveAttribute("maxlength", "80");
  });

  it("does not limit the email, which the browser checks as an address instead", () => {
    render(<SignUp />);
    expect(emailField()).not.toHaveAttribute("maxlength");
    expect(emailField()).toHaveAttribute("type", "email");
  });

  it("requires name, email and workspace and gives each the right autocomplete", () => {
    render(<SignUp />);
    for (const [field, autocomplete] of [
      [nameField(), "name"],
      [emailField(), "email"],
      [workspaceField(), "organization"],
    ] as const) {
      expect(field).toBeRequired();
      expect(field).toHaveAttribute("autocomplete", autocomplete);
    }
  });

  it("asks for a new password of at least ten characters", () => {
    render(<SignUp />);
    expect(passwordField()).toHaveAttribute("minlength", "10");
    expect(passwordField()).toHaveAttribute("autocomplete", "new-password");
  });

  it("offers sign-in to people who already have an account", () => {
    render(<SignUp />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "#/signin");
  });
});

describe("SignUp: result", () => {
  it("shows the server's reason and lets the person try again", async () => {
    mock = mockApi({
      "POST /auth/signup": { handler: () => ({ error: "That sign-up code has already been used." }), status: 403 },
    });
    config.signup = "code";
    render(<SignUp />);
    const user = userEvent.setup();
    await user.type(codeField() as HTMLElement, "used-code");
    await fillAccount(user);
    await user.click(submit());

    expect(await screen.findByRole("alert")).toHaveTextContent("That sign-up code has already been used.");
    expect(adopt).not.toHaveBeenCalled();
    expect(submit()).toBeEnabled();
    expect(codeField()).toHaveValue("used-code");
    expect(nameField()).toHaveValue("Ada Lovelace");
  });

  it("shows an error handed in from outside, such as a failed Google sign-up", () => {
    render(<SignUp error="Google did not accept that code." />);
    expect(screen.getByRole("alert")).toHaveTextContent("Google did not accept that code.");
  });

  it("shows the server's reason in place of the outside error once the form has been sent", async () => {
    mock = mockApi({
      "POST /auth/signup": { handler: () => ({ error: "That email already has an account." }), status: 409 },
    });
    render(<SignUp error="Google did not accept that code." />);
    expect(screen.getByRole("alert")).toHaveTextContent("Google did not accept that code.");
    const user = await fillAccount();
    await user.click(submit());

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That email already has an account."));
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText("Google did not accept that code.")).toBeNull();
  });

  it("says Creating, and disables the button, while the request is out", async () => {
    let release: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    mock = mockApi({ "POST /auth/signup": () => pending });
    render(<SignUp />);
    const user = await fillAccount();
    await user.click(submit());

    await waitFor(() => expect(screen.getByRole("button", { name: "Creating" })).toBeDisabled());
    release(me);
    await waitFor(() => expect(adopt).toHaveBeenCalledWith(me));
    expect(await screen.findByRole("button", { name: "Create workspace" })).toBeEnabled();
  });
});
