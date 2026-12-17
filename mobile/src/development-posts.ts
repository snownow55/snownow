import type { SupabaseClient } from "@supabase/supabase-js";
import { validPost } from "../../lib/app-post-validation.ts";
import { canSubmitPost } from "../../lib/auth-policy.ts";
import { validEdit } from "../../lib/post-edit.ts";
import { postingStatus } from "../../lib/posting-limit.ts";
import { findResort } from "../../lib/resort-master.ts";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function rpcError(error: { code: string }) {
  const status = error.code === "42501" ? 403 : ["22023", "23514"].includes(error.code) ? 400 : 503;
  return json({ error: "Development post operation failed" }, status);
}

export async function developmentPosts(client: SupabaseClient | null, path: string, init?: RequestInit) {
  if (!client) return json({ error: "Authentication unavailable" }, 503);
  if (path !== "/api/posts" && path !== "/api/posts/manage") return json({ error: "Unavailable on the development build" }, 404);

  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) return json({ error: "Authentication required" }, 401);
  const method = init?.method?.toUpperCase() ?? "GET";

  if (path === "/api/posts" && !canSubmitPost(user)) return json({ error: "Email verification required" }, 403);
  if (method === "GET") {
    if (path === "/api/posts/manage") {
      const { data, error } = await client.rpc("my_post_ids");
      return error ? rpcError(error) : json({ ids: data });
    }
    const { data, error } = await client.rpc("posting_status");
    const status = postingStatus(data);
    return error ? rpcError(error) : status ? json(status) : json({ error: "Posting status unavailable" }, 503);
  }
  if (path === "/api/posts" ? method !== "POST" : !["PATCH", "DELETE"].includes(method)) {
    return json({ error: "Method not allowed" }, 405);
  }

  if (new Headers(init?.headers).get("content-type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
    return json({ error: "JSON required" }, 415);
  }
  const raw = init?.body;
  if (typeof raw !== "string") return json({ error: "Invalid JSON" }, 400);
  if (new TextEncoder().encode(raw).byteLength > 16000) return json({ error: "Payload too large" }, 413);
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  if (path === "/api/posts/manage") {
    if (!body || !Number.isSafeInteger(body.id) || body.id <= 0 ||
        Object.keys(body).some(key => key !== "id" && !(method === "PATCH" && key === "fields")) ||
        (method === "PATCH" && !validEdit(body.fields))) return json({ error: "Invalid edit" }, 400);
    const { data, error } = method === "PATCH"
      ? await client.rpc("edit_snow_post", { post_id: body.id, payload: body.fields })
      : await client.rpc("delete_snow_post", { post_id: body.id });
    return error ? rpcError(error) : data === true ? json({ ok: true }) : json({ error: "Post not found" }, 404);
  }

  if (!validPost(body)) return json({ error: "Invalid post" }, 400);
  try {
    if (!(await findResort(client, body.resort))?.is_active) return json({ error: "Resort unavailable" }, 400);
  } catch {
    return json({ error: "Resort information unavailable" }, 503);
  }
  const { data, error: failure } = await client.rpc("submit_snow_post", { payload: body });
  if (failure) return rpcError(failure);
  const status = postingStatus(data);
  if (!status) return json({ error: "Post failed" }, 503);
  if (!status.allowed) {
    const response = json({ error: "Post rate limited", ...status }, 429);
    response.headers.set("Retry-After", String(status.retryAfterSeconds));
    return response;
  }
  return json({ ok: true, ...status }, 201);
}
