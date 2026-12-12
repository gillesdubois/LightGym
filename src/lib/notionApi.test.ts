import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectDatabase, writeNotionSession } from "./notionApi";

const database = "cccccccc-cccc-cccc-cccc-cccccccccccc";
const source = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const page = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const token = "test-credential";
const remote = vi.fn<typeof fetch>();
const ok = (value: unknown) => Response.json(value);
const dbReply = () => ok({ title: [{ plain_text: "Training" }], data_sources: [{ id: source }] });
const payload = (index: number) => JSON.parse(String(remote.mock.calls[index][1]?.body));

describe("direct Notion connection", () => {
  beforeEach(() => { remote.mockReset(); vi.stubGlobal("fetch", remote); });
  afterEach(() => vi.unstubAllGlobals());

  it("uses the database ID from a shared link and sends credentials only to the API", async () => {
    remote.mockResolvedValueOnce(dbReply()).mockResolvedValueOnce(ok({ properties: { "LightGym ID": { type: "rich_text" } } }));
    const link = "https://www.notion.so/Test-" + database.replaceAll("-", "") + "?v=" + source;
    await expect(connectDatabase(link, token)).resolves.toEqual({ source, name: "Training" });
    expect(remote.mock.calls.map(([url]) => url)).toEqual([
      "https://api.notion.com/v1/databases/" + database, "https://api.notion.com/v1/data_sources/" + source,
    ]);
    for (const [, options] of remote.mock.calls) {
      expect(options).toMatchObject({ credentials: "omit", redirect: "error", headers: { Authorization: "Bearer " + token } });
    }
  });

  it("rejects unrelated links before sending the credential", async () => {
    await expect(connectDatabase("https://example.com/" + database, token)).rejects.toThrow("database");
    expect(remote).not.toHaveBeenCalled();
  });

  it("adds the matching column to a new database and preserves existing property types", async () => {
    remote.mockResolvedValueOnce(dbReply()).mockResolvedValueOnce(ok({ properties: {} })).mockResolvedValueOnce(ok({}));
    await connectDatabase(database, token);
    expect(payload(2)).toEqual({ properties: { "LightGym ID": { rich_text: {} } } });
    remote.mockResolvedValueOnce(dbReply()).mockResolvedValueOnce(ok({ properties: { "LightGym ID": { type: "number" } } }));
    await expect(connectDatabase(database, token)).rejects.toThrow("schema");
    expect(remote).toHaveBeenCalledTimes(5);
  });

  it("creates and updates workout pages by stable session ID", async () => {
    const workout = { title: "Test", markdown: "Squat 4,4,4" };
    remote.mockResolvedValueOnce(ok({ results: [] })).mockResolvedValueOnce(ok({}));
    await writeNotionSession(token, source, "s", workout);
    expect(payload(1)).toMatchObject({ parent: { data_source_id: source }, markdown: workout.markdown });
    remote.mockResolvedValueOnce(ok({ results: [{ id: page }] })).mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({}));
    await writeNotionSession(token, source, "s", { ...workout, markdown: "Squat 4,4,5" });
    expect(payload(4).replace_content.new_str).toBe("Squat 4,4,5");
  });

  it("archives matching pages and rejects ambiguous matches", async () => {
    remote.mockResolvedValueOnce(ok({ results: [{ id: page }] })).mockResolvedValueOnce(ok({}));
    await writeNotionSession(token, source, "s");
    expect(payload(1)).toEqual({ in_trash: true });
    remote.mockResolvedValueOnce(ok({ results: [] }));
    await writeNotionSession(token, source, "s");
    remote.mockResolvedValueOnce(ok({ results: [{ id: page }, { id: page }] }));
    await expect(writeNotionSession(token, source, "s")).rejects.toThrow("duplicate");
  });

  it.each([[401, "token"], [403, "access"], [404, "access"], [429, "busy"], [503, "temporary"]] as const)(
    "reports Notion status %s without exposing upstream details", async (status, error) => {
      remote.mockResolvedValueOnce(new Response("upstream details", { status }));
      await expect(connectDatabase(database, token)).rejects.toThrow(error);
    });
});
