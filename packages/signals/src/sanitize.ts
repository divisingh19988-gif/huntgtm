// Pure input-hardening helpers for the key-gated integration surfaces (Gmail
// send, Gmail scan LIKE matching, Web Push endpoints). No I/O, fully testable.

// Remove CR/LF so a value cannot inject an extra email header. Email header
// values must stay on a single line.
export function stripHeaderValue(v: string): string {
  return v.replace(/[\r\n]/g, "").trim();
}

// Escape LIKE / ILIKE metacharacters so a value is matched literally instead of
// being interpreted as a wildcard pattern.
export function escapeLike(v: string): string {
  return v.replace(/([\\%_])/g, "\\$1");
}

// SSRF guard for an outbound URL the server will POST to (e.g. a Web Push
// endpoint the client supplied). Requires https and rejects hosts that are
// loopback, private, link-local, unique-local, CGNAT, or the cloud metadata
// address. It does NOT resolve DNS, so a public hostname that resolves to a
// private IP is not caught here; the push library owns the actual socket.
export function isSafeExternalUrl(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    return false;
  }
  // IPv6 literal (URL strips the brackets from hostname)
  if (host.includes(":")) {
    if (host === "::1") return false;
    if (host.startsWith("fc") || host.startsWith("fd")) return false; // unique-local
    if (host.startsWith("fe8") || host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb")) {
      return false; // link-local
    }
    return true;
  }
  // IPv4 literal
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false; // link-local + metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    return true;
  }
  return true; // public hostname
}
