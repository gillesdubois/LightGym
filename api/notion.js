// Vercel Node function for a personal deployment. The browser only gets a
// signed, database-scoped cookie. The Notion credential stays on the server.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

const cookieName = "__Host-lightgym-notion";
const lifetime = 60 * 60 * 24 * 90;
const compactId = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/i;
const digest = value => createHash("sha256").update(value).digest();
const signature = (key, value) => createHmac("sha256", key).update(value).digest("base64url");
const cookie = (value, age) => `${cookieName}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;

function databaseId(input) {
  if (typeof input !== "string") return "";
  let value = input.trim();
  if (value.startsWith("https://")) {
    try {
      const url = new URL(value);
      if (!/(^|\.)notion\.(so|site|com)$/.test(url.hostname)) return "";
      value = url.pathname.match(/([a-f0-9]{32})\/?$/i)?.[1] ?? "";
    } catch { return ""; }
  }
  const compact = value.replaceAll("-", "");
  return compactId.test(compact) ? compact.toLowerCase().replace(compactId, "$1-$2-$3-$4-$5") : "";
}

class ApiError extends Error {
  constructor(status, code) { super(code); this.status = status; }
}

function authorizedSource(req, key) {
  const value = (req.headers.cookie ?? "").split(/;\s*/).find(part => part.startsWith(cookieName + "="));
  const [source, expires, mac] = (value?.slice(cookieName.length + 1) ?? "").split(".");
  if (!source || databaseId(source) !== source || !(Number(expires) > Date.now()) || !mac ||
      !timingSafeEqual(digest(mac), digest(signature(key, source + "." + expires)))) {
    throw new ApiError(401, "pairing");
  }
  return source;
}

async function notion(path, method = "GET", body) {
  const response = await fetch("https://api.notion.com/v1/" + path, {
    method,
    headers: { Authorization: "Bearer " + process.env.NOTION_TOKEN, "Notion-Version": "2026-03-11", "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    if (response.status === 429) throw new ApiError(429, "busy");
    if ([401, 403, 404].includes(response.status)) throw new ApiError(422, "access");
    if (response.status === 400) throw new ApiError(422, "invalid");
    throw new ApiError(503, "temporary");
  }
  return response.json();
}

const richText = content => [{ type: "text", text: { content } }];

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "POST") throw new ApiError(405, "invalid");
    // A cross-origin HTML form cannot send this request. No CORS access is granted.
    if (!/^application\/json(?:;|$)/i.test(req.headers["content-type"] ?? "") ||
        req.headers["x-lightgym"] !== "notion" || req.headers["sec-fetch-site"] === "cross-site") {
      throw new ApiError(403, "invalid");
    }
    const body = req.body;
    if (!body || typeof body !== "object") throw new ApiError(400, "invalid");
    if (body.action === "disconnect") {
      res.setHeader("Set-Cookie", cookie("", 0));
      return res.status(200).json({ ok: true });
    }
    const key = process.env.LIGHTGYM_PAIRING_KEY;
    if (!key || key.length < 32 || !process.env.NOTION_TOKEN) throw new ApiError(503, "setup");

    if (body.action === "connect") {
      if (typeof body.key !== "string" || !timingSafeEqual(digest(body.key), digest(key))) throw new ApiError(401, "pairing");
      const id = databaseId(body.database);
      if (!id) throw new ApiError(400, "database");
      const db = await notion("databases/" + id);
      if (db.data_sources?.length !== 1) throw new ApiError(422, "schema");
      const source = databaseId(db.data_sources[0].id);
      if (!source) throw new ApiError(422, "schema");
      const schema = await notion("data_sources/" + source);
      if (schema.properties?.["LightGym ID"]?.type !== "rich_text") throw new ApiError(422, "schema");
      const value = source + "." + (Date.now() + lifetime * 1000);
      res.setHeader("Set-Cookie", cookie(value + "." + signature(key, value), lifetime));
      return res.status(200).json({ source, name: db.title.map(t => t.plain_text).join("") || db.data_sources[0].name || id });
    }

    const source = authorizedSource(req, key);
    if (body.source !== source) throw new ApiError(401, "pairing");
    const { id, title, markdown, action } = body;
    if (!["upsert", "archive"].includes(action) || typeof id !== "string" || !id || id.length > 2000) throw new ApiError(400, "invalid");
    if (action === "upsert" && (typeof title !== "string" || !title || title.length > 2000 ||
        typeof markdown !== "string" || !markdown || Buffer.byteLength(markdown) > 400000)) throw new ApiError(422, "invalid");

    // Look up inside the paired source on every attempt, including a retry
    // after Notion accepted a create but the device missed the response.
    const found = await notion("data_sources/" + source + "/query", "POST", {
      filter: { property: "LightGym ID", rich_text: { equals: id } }, page_size: 2,
    });
    if (found.results.length > 1) throw new ApiError(409, "duplicate");
    const page = found.results[0];
    if (action === "archive") {
      if (page) await notion("pages/" + page.id, "PATCH", { in_trash: true });
    } else {
      const properties = { title: { title: richText(title) }, "LightGym ID": { rich_text: richText(id) } };
      if (page) {
        await notion("pages/" + page.id, "PATCH", { properties });
        await notion("pages/" + page.id + "/markdown", "PATCH", { type: "replace_content", replace_content: { new_str: markdown } });
      } else {
        await notion("pages", "POST", { parent: { type: "data_source_id", data_source_id: source }, properties, markdown });
      }
    }
    return res.status(200).json({ ok: true });
  } catch (error) {
    return res.status(error instanceof ApiError ? error.status : 503)
      .json({ error: error instanceof ApiError ? error.message : "temporary" });
  }
}
