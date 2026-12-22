// Only fixed diagnostic values may cross the boundary into Preview logs.
const knownCodes = new Set([
  "missing-input-secret", "invalid-input-secret", "missing-input-response",
  "invalid-input-response", "expired-input-response", "already-seen-response",
  "bad-request", "missing-remoteip", "invalid-remoteip", "not-using-dummy-passcode",
  "sitekey-secret-mismatch",
]);

export async function verifyGuestCaptcha(
  token: string, sitekey: string, secret: string, hostname: string, send = fetch,
  report?: (reason: string, status: number, codes: string[]) => void,
): Promise<boolean> {
  const fail = (reason: string, status = 0, codes: string[] = []) => {
    report?.(reason, status, codes);
    return false;
  };
  if (!token || token.length > 8192 || !secret.trim() || !sitekey || !hostname) return fail("input");
  let response: Response;
  try {
    response = await send("https://api.hcaptcha.com/siteverify", {
      method: "POST", body: new URLSearchParams({ secret: secret.trim(), sitekey, response: token }),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
    });
  } catch (error) {
    return fail(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network");
  }
  const result = await response.json().catch(() => null);
  if (typeof result?.success !== "boolean") return fail("invalid-response", response.status);
  if (!response.ok || !result.success) {
    const raw = result["error-codes"];
    const codes = Array.isArray(raw) ? raw.filter(code => knownCodes.has(code)).slice(0, 8) : [];
    return fail(response.ok ? "rejected" : "http", response.status, codes);
  }
  if (!result.hostname || result.hostname === "not-provided") return fail("hostname-unavailable", response.status);
  if (result.hostname !== hostname) return fail("hostname-mismatch", response.status);
  return true;
}
