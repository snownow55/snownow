export async function verifyGuestCaptcha(
  token: string, sitekey: string, secret: string, hostname: string, send = fetch,
): Promise<boolean> {
  if (!token || token.length > 8192 || !secret || !sitekey || !hostname) return false;
  try {
    const response = await send("https://api.hcaptcha.com/siteverify", {
      method: "POST", body: new URLSearchParams({ secret, sitekey, response: token }),
      redirect: "error", cache: "no-store", signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return false;
    const result = await response.json();
    return result?.success === true && result.hostname === hostname;
  } catch {
    return false;
  }
}
