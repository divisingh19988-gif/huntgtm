import { describe, it, expect } from "vitest";
import { stripHeaderValue, escapeLike, isSafeExternalUrl } from "./sanitize.ts";

describe("stripHeaderValue", () => {
  it("removes CR/LF so extra headers cannot be injected", () => {
    const out = stripHeaderValue("a@b.com\r\nBcc: evil@x.com");
    expect(out.includes("\n")).toBe(false);
    expect(out.includes("\r")).toBe(false);
  });
  it("trims and leaves a clean value intact", () => {
    expect(stripHeaderValue("  Hello there  ")).toBe("Hello there");
  });
});

describe("escapeLike", () => {
  it("escapes %, _ and backslash", () => {
    expect(escapeLike("50%_off\\x")).toBe("50\\%\\_off\\\\x");
  });
  it("leaves a plain company name unchanged", () => {
    expect(escapeLike("Acme GmbH")).toBe("Acme GmbH");
  });
});

describe("isSafeExternalUrl", () => {
  it("allows a real https push host", () => {
    expect(isSafeExternalUrl("https://fcm.googleapis.com/fcm/send/abc")).toBe(true);
  });
  it("rejects non-https", () => {
    expect(isSafeExternalUrl("http://fcm.googleapis.com/x")).toBe(false);
  });
  it("rejects loopback, private, link-local and metadata", () => {
    expect(isSafeExternalUrl("https://127.0.0.1/x")).toBe(false);
    expect(isSafeExternalUrl("https://10.0.0.5/x")).toBe(false);
    expect(isSafeExternalUrl("https://192.168.1.1/x")).toBe(false);
    expect(isSafeExternalUrl("https://172.16.0.1/x")).toBe(false);
    expect(isSafeExternalUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeExternalUrl("https://[::1]/x")).toBe(false);
    expect(isSafeExternalUrl("https://localhost/x")).toBe(false);
  });
  it("rejects garbage", () => {
    expect(isSafeExternalUrl("not a url")).toBe(false);
  });
});
