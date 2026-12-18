import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ForgotPassword, resetToken } from "./Auth";

describe("Forgot your password?", () => {
  it("is a disclosure that opens from the keyboard", async () => {
    const user = userEvent.setup();
    const { container } = render(<ForgotPassword help={null} />);
    const details = container.querySelector("details")!;
    expect(details.open).toBe(false);

    // A native <summary> in <details>: browsers give it Enter/Space activation, which jsdom does
    // not emulate, so check it is reached by Tab and that activating it opens the panel.
    await user.tab();
    const summary = screen.getByText("Forgot your password?");
    expect(summary).toHaveFocus();
    expect(summary.tagName).toBe("SUMMARY");
    expect(summary.parentElement).toBe(details);
    await user.click(summary);

    expect(details.open).toBe(true);
    expect(screen.getByText(/ask the operator of this server for a reset link/i)).toBeVisible();
  });

  it("shows the operator's contact text as plain text, never as markup", async () => {
    const help = 'Ask <img src=x onerror="alert(1)"> on #support';
    const { container } = render(<ForgotPassword help={help} />);
    await userEvent.setup().click(screen.getByText("Forgot your password?"));

    expect(screen.getByText(help)).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("works without contact text", async () => {
    render(<ForgotPassword />);
    await userEvent.setup().click(screen.getByText("Forgot your password?"));
    expect(screen.getByText(/sends no email/i)).toBeInTheDocument();
  });

  it("asks for no email, so it cannot tell anyone which accounts exist", () => {
    const { container } = render(<ForgotPassword help="Ask ops" />);
    expect(container.querySelector('input[type="email"]')).toBeNull();
    expect(screen.queryByLabelText(/email/i)).toBeNull();
  });

  it("opens the reset page for a pasted link, and refuses anything else", async () => {
    const user = userEvent.setup();
    location.hash = "";
    render(<ForgotPassword />);
    await user.click(screen.getByText("Forgot your password?"));
    const field = screen.getByLabelText("Already have a reset link?");

    await user.type(field, "https://concord.example/#/resets/nope/<x>");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText(/not a reset link/i)).toBeInTheDocument();
    expect(location.hash).toBe("");

    await user.clear(field);
    await user.type(field, "https://concord.example/#/reset/abc_DEF-123");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(location.hash).toBe("#/reset/abc_DEF-123");
  });
});

describe("resetToken", () => {
  it.each([
    ["https://concord.example/#/reset/abc_DEF-123", "abc_DEF-123"],
    ["  #/reset/tok  ", "tok"],
    ["tok-only", "tok-only"],
    ["", null],
    ["https://concord.example/#/reset/", null],
    ["two words", null],
    ["#/reset/a/b", null],
  ])("reads %j as %j", (input, expected) => {
    expect(resetToken(input)).toBe(expected);
  });
});
