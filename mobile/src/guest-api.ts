import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { SecureStoragePlugin } from "capacitor-secure-storage-plugin";

// Keep the guest capability independent of Supabase sessions and WebView cookies.
let pending: Promise<string> | undefined;
async function loadKey(name: string) {
  const { value: keys } = await SecureStoragePlugin.keys();
  if (keys.includes(name)) {
    const { value } = await SecureStoragePlugin.get({ key: name });
    if (!/^[0-9a-f]{64}$/.test(value)) throw new Error("Invalid guest credential");
    return value;
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const value = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  const saved = await SecureStoragePlugin.set({ key: name, value });
  if (!saved.value) throw new Error("Guest storage unavailable");
  return value;
}

export async function guestRequest(origin: string, init?: RequestInit) {
  if (!Capacitor.isNativePlatform() || !origin.startsWith("https://")) return Response.json({}, { status: 503 });
  const method = init?.method ?? "GET";
  if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) return Response.json({}, { status: 405 });
  pending ??= loadKey("snow-guest-" + import.meta.env.VITE_SUPABASE_PROJECT_REF).finally(() => { pending = undefined; });
  const key = await pending;
  init?.signal?.throwIfAborted();
  const result = await CapacitorHttp.request({
    url: origin + "/api/guest/posts", method,
    headers: {
      Origin: "capacitor://localhost", Authorization: "Guest " + key,
      Accept: "application/json", "Content-Type": "application/json",
    },
    data: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    connectTimeout: 15000, readTimeout: 20000, disableRedirects: true,
  });
  return Response.json(result.data ?? {}, { status: result.status });
}
