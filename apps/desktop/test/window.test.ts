import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

// Only the pure rules and a fake shell are used here; no window is ever created.
const openExternalSpy = vi.fn(async (_url: string) => {});
vi.mock("electron", () => ({ app: { isPackaged: false }, shell: { openExternal: openExternalSpy } }));

const { blocksSubframeNavigation, isAllowedExternal, isSameOrigin, lockDownSession, openExternal } = await import(
  "../src/window"
);

describe("isAllowedExternal", () => {
  it("allows https", () => {
    expect(isAllowedExternal("https://orthex.example/login?code=X")).toBe(true);
  });

  it("allows http only on a loopback host", () => {
    expect(isAllowedExternal("http://localhost:3000/login")).toBe(true);
    expect(isAllowedExternal("http://127.0.0.1:3400/")).toBe(true);
    expect(isAllowedExternal("http://[::1]:3000/x")).toBe(true);
    expect(isAllowedExternal("http://evil.example")).toBe(false);
    expect(isAllowedExternal("http://localhost.evil.example/")).toBe(false);
    expect(isAllowedExternal("http://127.0.0.2/")).toBe(false);
  });

  it("refuses every other scheme and garbage", () => {
    expect(isAllowedExternal("file:///C:/x")).toBe(false);
    expect(isAllowedExternal("javascript:alert(1)")).toBe(false);
    expect(isAllowedExternal("data:text/html,<b>x</b>")).toBe(false);
    expect(isAllowedExternal("ms-settings:")).toBe(false);
    expect(isAllowedExternal("ftp://example.com/")).toBe(false);
    expect(isAllowedExternal("not a url")).toBe(false);
    expect(isAllowedExternal("")).toBe(false);
  });
});

describe("isSameOrigin", () => {
  const server = "http://127.0.0.1:41234/?token=abc";

  it("accepts the server's own origin, any path or query", () => {
    expect(isSameOrigin("http://127.0.0.1:41234/", server)).toBe(true);
    expect(isSameOrigin("http://127.0.0.1:41234/x?token=abc#y", server)).toBe(true);
  });

  it("refuses another port, host, scheme or garbage", () => {
    expect(isSameOrigin("http://127.0.0.1:41235/", server)).toBe(false);
    expect(isSameOrigin("http://localhost:41234/", server)).toBe(false);
    expect(isSameOrigin("https://127.0.0.1:41234/", server)).toBe(false);
    expect(isSameOrigin("https://example.com/", server)).toBe(false);
    expect(isSameOrigin("file:///C:/x", server)).toBe(false);
    expect(isSameOrigin("about:blank", server)).toBe(false);
    expect(isSameOrigin("nonsense", server)).toBe(false);
  });
});

describe("openExternal", () => {
  afterEach(() => {
    delete process.env.ORTHEX_DESKTOP_TEST_EXTERNAL_LOG;
    openExternalSpy.mockClear();
  });

  it("opens the parsed, normalised href, never the raw string", () => {
    openExternal("HTTPS://Example.COM/a b?x=1");
    expect(openExternalSpy).toHaveBeenCalledTimes(1);
    expect(openExternalSpy).toHaveBeenCalledWith("https://example.com/a%20b?x=1");
  });

  it("drops a refused URL", () => {
    openExternal("http://evil.example/");
    openExternal("file:///C:/x");
    expect(openExternalSpy).not.toHaveBeenCalled();
  });

  it("logs the normalised href in the test-log mode", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orthex-ext-"));
    try {
      const log = path.join(dir, "external.log");
      process.env.ORTHEX_DESKTOP_TEST_EXTERNAL_LOG = log;
      openExternal("http://LOCALHOST:3000/login");
      expect(fs.readFileSync(log, "utf8")).toBe("http://localhost:3000/login\n");
      expect(openExternalSpy).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("blocksSubframeNavigation", () => {
  const server = "http://127.0.0.1:41234/?token=abc";

  it("blocks a subframe heading off the server origin", () => {
    expect(blocksSubframeNavigation({ isMainFrame: false, url: "https://example.com/" }, server)).toBe(true);
    expect(blocksSubframeNavigation({ isMainFrame: false, url: "about:blank" }, server)).toBe(true);
    expect(blocksSubframeNavigation({ isMainFrame: false, url: "http://127.0.0.1:41235/" }, server)).toBe(true);
  });

  it("allows a same-origin subframe and leaves the main frame to will-navigate", () => {
    expect(blocksSubframeNavigation({ isMainFrame: false, url: "http://127.0.0.1:41234/x" }, server)).toBe(false);
    expect(blocksSubframeNavigation({ isMainFrame: true, url: "https://example.com/" }, server)).toBe(false);
  });
});

describe("lockDownSession", () => {
  it("denies every permission request and check", () => {
    let request: ((...a: unknown[]) => void) | undefined;
    let check: ((...a: unknown[]) => boolean) | undefined;
    lockDownSession({
      setPermissionRequestHandler: ((h: typeof request) => {
        request = h;
      }) as never,
      setPermissionCheckHandler: ((h: typeof check) => {
        check = h;
      }) as never,
    });
    const callback = vi.fn();
    for (const p of ["media", "notifications", "geolocation", "clipboard-read"]) request!({}, p, callback, {});
    expect(callback.mock.calls).toEqual([[false], [false], [false], [false]]);
    expect(check!({}, "notifications", "http://127.0.0.1:1", {})).toBe(false);
    expect(check!(null, "media", "https://example.com", {})).toBe(false);
  });
});
