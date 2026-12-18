import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Network } from "./api";
import { Addr, NetworkContext, short } from "./ui";

// Well-formed strkeys: a leading G / C / M followed by base32 (A-Z, 2-7) up to the real length.
const ACCOUNT = "GDKRY7GNU3CJQX6FMT2BIPW5ELSZAHOV4DKRY7GNU3CJQX6FMT2BIPW5";
const CONTRACT = "CLQV27EJOTY5CHMRW3AFKPUZ6DINSX4BGLQV27EJOTY5CHMRW3AFKPUZ";
const MUXED = "MBEHKNQTWZ47CFILORUX25ADGJMPSVY36BEHKNQTWZ47CFILORUX25ADGJMPSVY36BEHK";

function renderAddr(value: string | null | undefined, network?: Network) {
  const node = <Addr value={value} />;
  return render(network ? <NetworkContext.Provider value={network}>{node}</NetworkContext.Provider> : node);
}

const link = () => screen.queryByRole("link");
const copyButton = () => screen.getByRole("button");
/** The copy icon is the faint one; the tick that replaces it is not hidden until hover. */
const showsTick = () => !copyButton().querySelector("svg")?.classList.contains("opacity-0");

let writeText: ReturnType<typeof vi.fn>;
const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function stubClipboard(impl: (text: string) => Promise<void>) {
  writeText = vi.fn(impl);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  stubClipboard(() => Promise.resolve());
});

afterEach(() => {
  vi.useRealTimers();
  if (original) Object.defineProperty(navigator, "clipboard", original);
  else Reflect.deleteProperty(navigator, "clipboard");
});

describe("short", () => {
  it("leaves up to 14 characters alone and shortens anything longer to five, an ellipsis, five", () => {
    expect(short("")).toBe("");
    expect(short("holder-42")).toBe("holder-42");
    expect(short("12345678901234")).toBe("12345678901234");
    expect(short("123456789012345")).toBe("12345…12345");
    expect(short(ACCOUNT)).toBe(`GDKRY…${ACCOUNT.slice(-5)}`);
  });
});

describe("Addr rendering", () => {
  it("shows a long address truncated, with the whole value in the tooltip", () => {
    renderAddr(ACCOUNT);
    expect(copyButton()).toHaveTextContent(`GDKRY…${ACCOUNT.slice(-5)}`);
    expect(copyButton()).not.toHaveTextContent(ACCOUNT);
    expect(copyButton()).toHaveAttribute("title", `${ACCOUNT} (click to copy)`);
  });

  it("shows a short id as it is", () => {
    renderAddr("holder-42");
    expect(copyButton()).toHaveTextContent("holder-42");
    expect(copyButton()).toHaveAttribute("title", "holder-42 (click to copy)");
  });

  it.each([null, undefined, ""])("renders 'none' for %j, with nothing to click", (value) => {
    const { container } = renderAddr(value);
    expect(container).toHaveTextContent("none");
    expect(container.textContent).toBe("none");
    expect(screen.queryByRole("button")).toBeNull();
    expect(link()).toBeNull();
  });
});

describe("Addr explorer link", () => {
  it("links a G account to the public explorer on mainnet", () => {
    renderAddr(ACCOUNT, "mainnet");
    expect(link()).toHaveAttribute("href", `https://stellar.expert/explorer/public/account/${ACCOUNT}`);
    expect(link()).toHaveAccessibleName("Open account on Stellar Expert");
  });

  it("links a C contract to /contract/ on mainnet", () => {
    renderAddr(CONTRACT, "mainnet");
    expect(link()).toHaveAttribute("href", `https://stellar.expert/explorer/public/contract/${CONTRACT}`);
    expect(link()).toHaveAccessibleName("Open contract on Stellar Expert");
  });

  it("uses the testnet explorer under a testnet context, for both kinds", () => {
    const { unmount } = renderAddr(ACCOUNT, "testnet");
    expect(link()).toHaveAttribute("href", `https://stellar.expert/explorer/testnet/account/${ACCOUNT}`);
    unmount();
    renderAddr(CONTRACT, "testnet");
    expect(link()).toHaveAttribute("href", `https://stellar.expert/explorer/testnet/contract/${CONTRACT}`);
  });

  it("defaults to mainnet when no network is provided", () => {
    renderAddr(ACCOUNT);
    expect(link()?.getAttribute("href")).toContain("/explorer/public/account/");
  });

  it("opens in a new tab without leaking the opener", () => {
    renderAddr(ACCOUNT);
    expect(link()).toHaveAttribute("target", "_blank");
    expect(link()).toHaveAttribute("rel", "noreferrer");
  });

  it("gives a muxed M address no link", () => {
    renderAddr(MUXED);
    expect(link()).toBeNull();
    expect(copyButton()).toHaveTextContent(`MBEHK…${MUXED.slice(-5)}`);
  });

  it("gives a short id no link, even one that starts with a G or a C", () => {
    for (const id of ["holder-42", "CUST-1", "G-77"]) {
      const { unmount } = renderAddr(id);
      expect(link()).toBeNull();
      unmount();
    }
  });

  it("links only when the value is exactly 56 characters of A-Z and 2-7", () => {
    const bad = [
      ACCOUNT.slice(0, -1), // 55 characters
      `${ACCOUNT}A`, // 57 characters
      `g${ACCOUNT.slice(1)}`, // lower-case prefix
      `M${ACCOUNT.slice(1)}`, // right length, but only G and C are linked
      `S${ACCOUNT.slice(1)}`, // a secret seed must never get a link
      `${ACCOUNT.slice(0, 20)}1${ACCOUNT.slice(21)}`, // 1 is not base32
      `${ACCOUNT.slice(0, 20)}0${ACCOUNT.slice(21)}`, // neither is 0
      `${ACCOUNT.slice(0, 20)}a${ACCOUNT.slice(21)}`, // nor lower case
      ` ${ACCOUNT}`, // padding
    ];
    for (const value of bad) {
      const { unmount } = renderAddr(value);
      expect(link(), JSON.stringify(value)).toBeNull();
      unmount();
    }
  });
});

describe("Addr copy", () => {
  it("copies the full value, not the shortened one", async () => {
    renderAddr(ACCOUNT);
    fireEvent.click(copyButton());
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(ACCOUNT);
  });

  it("copies a short id too", () => {
    renderAddr("holder-42");
    fireEvent.click(copyButton());
    expect(writeText).toHaveBeenCalledWith("holder-42");
  });

  it("shows a tick once copied and puts the copy icon back after 1.2 seconds", async () => {
    renderAddr(ACCOUNT);
    expect(showsTick()).toBe(false);
    fireEvent.click(copyButton());
    await act(async () => {
      await Promise.resolve();
    });
    expect(showsTick()).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1199);
    });
    expect(showsTick()).toBe(true);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(showsTick()).toBe(false);
  });

  it("can be copied again after the tick has gone", async () => {
    renderAddr(ACCOUNT);
    for (let i = 1; i <= 2; i++) {
      fireEvent.click(copyButton());
      await act(async () => {
        await Promise.resolve();
      });
      expect(showsTick()).toBe(true);
      act(() => {
        vi.advanceTimersByTime(1200);
      });
      expect(showsTick()).toBe(false);
      expect(writeText).toHaveBeenCalledTimes(i);
    }
  });

  it("stays usable when the clipboard rejects: no tick, no error, the full value still in the tooltip, and it can be tried again", async () => {
    stubClipboard(() => Promise.reject(new DOMException("denied", "NotAllowedError")));
    // An unhandled rejection would fail the whole run, so a dropped `.catch` shows up here.
    renderAddr(ACCOUNT);
    fireEvent.click(copyButton());
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(showsTick()).toBe(false);
    expect(copyButton()).toHaveTextContent(`GDKRY…${ACCOUNT.slice(-5)}`);
    expect(copyButton()).toHaveAttribute("title", `${ACCOUNT} (click to copy)`);
    expect(link()).toHaveAttribute("href", expect.stringContaining(ACCOUNT));

    fireEvent.click(copyButton());
    await vi.advanceTimersByTimeAsync(2000);
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(showsTick()).toBe(false);
  });

  it("does nothing, and does not throw, on a page with no clipboard", () => {
    Reflect.deleteProperty(navigator, "clipboard");
    expect(navigator.clipboard).toBeUndefined();
    renderAddr(ACCOUNT);
    expect(() => fireEvent.click(copyButton())).not.toThrow();
    expect(showsTick()).toBe(false);
    expect(copyButton()).toHaveAttribute("title", `${ACCOUNT} (click to copy)`);
  });

  // Today a refused copy is silent: the tick simply never appears. The issue asks for it to say so.
  it.todo("tells the person when the copy was refused");
});
