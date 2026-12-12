import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/notion.js";

const key = "a".repeat(32);
const source = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const database = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const headers = { "content-type": "application/json", "x-lightgym": "notion" };
let remote;
let auth;

async function invoke(body, extra = {}) {
  const res = {
    headers: {}, setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; }, json(value) { this.body = value; },
  };
  await handler({ method: "POST", headers: { ...headers, cookie: auth, ...extra }, body }, res);
  return res;
}
const reply = value => new Response(JSON.stringify(value));
async function pair() {
  remote.mockResolvedValueOnce(reply({ title: [{ plain_text: "Training" }], data_sources: [{ id: source }] }))
    .mockResolvedValueOnce(reply({ properties: { "LightGym ID": { type: "rich_text" } } }));
  const res = await invoke({ action: "connect", key, database: "https://www.notion.so/Test-" + database.replaceAll("-", "") + "?v=" + source });
  expect(res.body).toEqual({ name: "Training", source });
  expect(res.headers["Set-Cookie"]).toContain("HttpOnly");
  auth = res.headers["Set-Cookie"].split(";")[0];
  expect(remote.mock.calls[0][0]).toBe("https://api.notion.com/v1/databases/" + database);
  remote.mockClear();
}

describe("personal Notion endpoint", () => {
  beforeEach(() => {
    vi.stubEnv("LIGHTGYM_PAIRING_KEY", key);
    vi.stubEnv("NOTION_TOKEN", "test-token");
    remote = vi.fn();
    vi.stubGlobal("fetch", remote);
    auth = "";
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("requires deployment secrets, pairing and same-site JSON", async () => {
    expect((await invoke({ action: "connect", key: "wrong", database })).code).toBe(401);
    expect((await invoke({ action: "upsert", source })).code).toBe(401);
    expect((await invoke({ action: "connect", key, database }, { "sec-fetch-site": "cross-site" })).code).toBe(403);
    vi.stubEnv("NOTION_TOKEN", "");
    expect((await invoke({ action: "connect", key, database })).body.error).toBe("setup");
    expect(remote).not.toHaveBeenCalled();
  });
  it("binds a cookie to its chosen source and detects missing database properties", async () => {
    await pair();
    expect((await invoke({ action: "archive", source: database, id: "s" })).code).toBe(401);
    expect(remote).not.toHaveBeenCalled();
    remote.mockResolvedValueOnce(reply({ data_sources: [{ id: source }] })).mockResolvedValueOnce(reply({ properties: {} }));
    expect((await invoke({ action: "connect", key, database })).body.error).toBe("schema");
  });
  it("creates once, then updates a matching page when a send is repeated", async () => {
    await pair();
    const session = { action: "upsert", source, id: "s", title: "Test", markdown: "Squat 3x: 4,4,4" };
    remote.mockResolvedValueOnce(reply({ results: [] })).mockResolvedValueOnce(reply({ id: "p" }));
    expect((await invoke(session)).code).toBe(200);
    expect(JSON.parse(remote.mock.calls[1][1].body)).toMatchObject({ parent: { data_source_id: source }, markdown: session.markdown });
    remote.mockResolvedValueOnce(reply({ results: [{ id: "p" }] })).mockResolvedValueOnce(reply({})).mockResolvedValueOnce(reply({}));
    expect((await invoke({ ...session, markdown: "Squat 3x: 4,4,5" })).code).toBe(200);
    expect(remote.mock.calls[4][0]).toContain("pages/p/markdown");
    expect(JSON.parse(remote.mock.calls[4][1].body).replace_content.new_str).toBe("Squat 3x: 4,4,5");
  });
  it("archives by session ID, tolerates repeated archives, and rejects ambiguous matches", async () => {
    await pair();
    const command = { action: "archive", source, id: "s" };
    remote.mockResolvedValueOnce(reply({ results: [{ id: "p" }] })).mockResolvedValueOnce(reply({}));
    expect((await invoke(command)).code).toBe(200);
    expect(JSON.parse(remote.mock.calls[1][1].body)).toEqual({ in_trash: true });
    remote.mockResolvedValueOnce(reply({ results: [] })).mockResolvedValueOnce(reply({ results: [{ id: "p" }, { id: "q" }] }));
    expect((await invoke(command)).code).toBe(200);
    expect((await invoke(command)).body.error).toBe("duplicate");
  });
  it("keeps upstream details private and reports rate limits to the queue", async () => {
    await pair();
    remote.mockResolvedValueOnce(new Response("private upstream details", { status: 429 }));
    expect((await invoke({ action: "archive", source, id: "s" })).body).toEqual({ error: "busy" });
  });
});
