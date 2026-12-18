import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "./ui";

function Boom({ message = "boom" }: { message?: string }): ReactNode {
  throw new Error(message);
}

let consoleError: ReturnType<typeof vi.spyOn>;
let reload: ReturnType<typeof vi.fn>;

beforeEach(() => {
  // React logs every error a boundary catches; that is noise here, not a failure.
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  reload = vi.fn();
  vi.stubGlobal("location", { ...window.location, reload });
});

afterEach(() => {
  consoleError.mockRestore();
  vi.unstubAllGlobals();
});

describe("ErrorBoundary", () => {
  it("shows what went wrong in an alert, with a Reload button", () => {
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("This screen stopped working: boom");
    expect(screen.getByRole("button", { name: "Reload" })).toBeEnabled();
  });

  it("reloads the page when Reload is pressed, once per press", async () => {
    const user = userEvent.setup();
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(reload).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("renders its children and no alert when nothing throws", () => {
    render(
      <ErrorBoundary>
        <p>All well</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("All well")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
  });

  it("recovers when it is given a new key and a child that does not throw, as the shell does on navigation", () => {
    const { rerender } = render(
      <ErrorBoundary key="reconciliation">
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toBeInTheDocument();

    rerender(
      <ErrorBoundary key="holdings">
        <p>Holdings</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText("Holdings")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
  });

  it("stays on the error under the same key even if the child would no longer throw", () => {
    const { rerender } = render(
      <ErrorBoundary key="same">
        <Boom />
      </ErrorBoundary>,
    );
    rerender(
      <ErrorBoundary key="same">
        <p>Fixed</p>
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("boom");
    expect(screen.queryByText("Fixed")).not.toBeInTheDocument();
  });

  it("shows the new message when a new key brings a different failure", () => {
    const { rerender } = render(
      <ErrorBoundary key="a">
        <Boom message="first" />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("first");
    rerender(
      <ErrorBoundary key="b">
        <Boom message="second" />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("This screen stopped working: second");
    expect(screen.queryByText(/first/)).not.toBeInTheDocument();
  });

  it("does not swallow other trees: a sibling outside the boundary stays mounted, and so does another boundary", () => {
    render(
      <>
        <nav>Sidebar</nav>
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
        <ErrorBoundary>
          <p>Neighbour</p>
        </ErrorBoundary>
      </>,
    );
    expect(screen.getByText("Sidebar")).toBeInTheDocument();
    expect(screen.getByText("Neighbour")).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });

  it("keeps a sibling's own state when a child fails later, after it has been using the page", async () => {
    const user = userEvent.setup();
    function Counter() {
      const [n, setN] = useState(0);
      return <button onClick={() => setN(n + 1)}>Clicks: {n}</button>;
    }
    function Fragile() {
      const [broken, setBroken] = useState(false);
      if (broken) throw new Error("late failure");
      return <button onClick={() => setBroken(true)}>Break it</button>;
    }
    render(
      <>
        <Counter />
        <ErrorBoundary>
          <Fragile />
        </ErrorBoundary>
      </>,
    );
    await user.click(screen.getByRole("button", { name: "Clicks: 0" }));
    await user.click(screen.getByRole("button", { name: "Break it" }));
    expect(screen.getByRole("alert")).toHaveTextContent("late failure");
    expect(screen.getByRole("button", { name: "Clicks: 1" })).toBeInTheDocument();
  });

  it("shows an error with an empty message as the bare prefix", () => {
    render(
      <ErrorBoundary>
        <Boom message="" />
      </ErrorBoundary>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/^This screen stopped working:\s*$/);
  });

  // Today a thrown string, an object without a message, or null escapes the boundary (the last as a
  // TypeError) and blanks the whole app instead of showing this screen's message.
  it.todo("shows an alert when something other than an Error is thrown");
});
