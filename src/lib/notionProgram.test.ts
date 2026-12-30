import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXAMPLE_PROGRAM } from "./program";
import { notionProgramText, programKey, programSnapshot, reconcileProgram } from "./notionProgram";
import { createSession } from "./sessions";
import { getData, migrate, readBackup, replaceAll, replaceSavedProgram, update } from "./store";

const base = "## Monday\n- Squat 3x [8]";
const local = base.replace("8", "9");
const remote = base.replace("8", "10");
const source = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const conn = { source, lang: "en" as const };
const api = vi.fn<typeof fetch>();
const ok = (body: unknown) => Response.json(body);
const respond = (markdown: string, extra = {}) => {
  api.mockResolvedValueOnce(ok({ results: [{ id, last_edited_time: "2026-03-10T10:01:00Z" }] }))
    .mockResolvedValueOnce(ok({ markdown, ...extra }));
};
const paired = async () => ({ ...conn, programBase: await programKey(base) });
const sync = async () => reconcileProgram(await paired(), "test", getData());
beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  vi.stubGlobal("fetch", api.mockReset());
  replaceAll(migrate({ programText: base }));
});
afterEach(() => vi.unstubAllGlobals());

describe("two-way program sync", () => {
  it("ignores presentation, metadata, escaped targets, newlines and equivalent bullets", async () => {
    const md = "**Dernière modification** · 2026-12-01 10:30 UTC\r\n<empty-block/>\r\n## **Monday**\r\n• Squat 3x \\[8\\]";
    expect(notionProgramText(md)).toBe(base);
    respond(md);
    expect((await sync()).kind).toBe("same");
    expect(api).toHaveBeenCalledTimes(2);
    expect(getData().programHistory).toEqual([]);
  });

  it.each(["fr", "en"] as const)("accepts the complete %s example and preserves live sessions", async lang => {
    const session = createSession("2026-03-10");
    update(d => { d.sessions.push(session); d.activeId = session.id; d.drafts.import = "untouched"; });
    respond(EXAMPLE_PROGRAM[lang]);
    const old = await programSnapshot(conn.lang, getData());
    const result = await reconcileProgram({ ...conn, programHash: old.hash }, "test", getData());
    expect(result.kind).toBe("received");
    expect(getData()).toMatchObject({
      sessions: [session], activeId: session.id, drafts: { import: "untouched" },
      programText: EXAMPLE_PROGRAM[lang].trim(), programFromNotion: true,
      programUpdatedAt: Date.parse("2026-03-10T10:01:00Z"), programHistory: [{ text: base }],
    });
    expect(api).toHaveBeenCalledTimes(2);
  });

  it("only patches a local change against the exact markdown previously read", async () => {
    update(d => { d.programText = local; });
    respond(base + "\n");
    api.mockResolvedValueOnce(ok({ markdown: local }));
    expect((await sync()).kind).toBe("sent");
    expect(api.mock.calls[2][0]).toContain("pages/" + id + "/markdown");
    const patch = JSON.parse(String(api.mock.calls[2][1]?.body));
    expect(patch.type).toBe("update_content");
    expect(patch.update_content.content_updates[0].old_str).toBe(base + "\n");
    expect(patch.update_content.content_updates[0].new_str).toContain(local);
  });

  it("rechecks the remote version before resolving a conflict, including initial pairing", async () => {
    update(d => { d.programText = local; });
    respond(remote);
    const first = await reconcileProgram(conn, "test", getData());
    if (first.kind !== "review") throw new Error("expected conflict");
    expect(first.review.reason).toBe("conflict");
    const newer = remote.replace("10", "11");
    respond(newer);
    const next = await reconcileProgram(await paired(), "test", getData(), { review: first.review, keep: "local" });
    if (next.kind !== "review") throw new Error("expected new conflict");
    expect(next.review.remote).toBe(newer);
    expect(api).toHaveBeenCalledTimes(4);
    expect(getData().programText).toBe(local);
    respond(newer);
    const resolved = await reconcileProgram(await paired(), "test", getData(), { review: next.review, keep: "remote" });
    expect(resolved.kind).toBe("received");
    expect(getData().programHistory.map(v => v.text)).toEqual([local, base]);
  });

  it("keeps a dirty draft and detects edits during a pending read", async () => {
    update(d => { d.drafts.program = JSON.stringify(local); });
    respond(remote);
    expect(await sync()).toMatchObject({ kind: "review", review: { reason: "draft" } });
    expect(getData().drafts.program).toBe(JSON.stringify(local));
    const previous = getData();
    update(d => { d.programText = local; delete d.drafts.program; });
    respond(remote);
    expect(await reconcileProgram(await paired(), "test", previous)).toEqual({ kind: "stale" });
    expect(getData().programText).toBe(local);
  });

  it("distinguishes a first sync from a deleted page or a cleared device", async () => {
    api.mockResolvedValueOnce(ok({ results: [] }));
    expect(await sync()).toMatchObject({ kind: "review", review: { reason: "missing" } });
    expect(api).toHaveBeenCalledTimes(1);
    api.mockResolvedValueOnce(ok({ results: [] })).mockResolvedValueOnce(ok({ id }));
    expect((await reconcileProgram(conn, "test", getData())).kind).toBe("sent");
    replaceAll(migrate({}));
    respond(remote);
    expect(await sync()).toMatchObject({ kind: "review", review: { reason: "cleared" } });
    respond(remote);
    expect((await reconcileProgram(conn, "test", getData())).kind).toBe("received");
    expect(getData().programText).toBe(remote);
  });

  it.each([
    ["", {}], ["<empty-block/>", {}], ["Free notes", {}], ["## Empty", {}], ["## Invalid\n- Squat 0x [8]", {}],
    [remote, { truncated: true }], [remote, { unknown_block_ids: [id] }], [remote, { warnings: [{}] }],
  ] as const)("rejects an unsafe remote page without writing %s %j", async (text, extra) => {
    respond(text, extra);
    await expect(sync()).rejects.toThrow(/invalidProgram|incomplete/);
    expect(api).toHaveBeenCalledTimes(2);
    expect(getData().programText).toBe(base);
  });

  it("does not commit an incoming change if local storage is full", async () => {
    vi.stubGlobal("localStorage", { setItem: () => { throw new Error("quota"); } });
    respond(remote);
    await expect(sync()).rejects.toThrow("storage");
    expect(getData().programText).toBe(base);
  });
});

describe("program history", () => {
  it("limits previous versions, validates backups and makes a restore reversible", () => {
    for (let i = 0; i < 13; i++) update(d => { d.programText = String(i); });
    const data = getData();
    expect(data.programHistory).toHaveLength(10);
    expect(data.programHistory.at(-1)?.text).toBe("2");
    expect(readBackup(JSON.parse(JSON.stringify(data)))).toEqual(data);
    expect(() => readBackup({ ...data, programHistory: [{ text: 10 }] })).toThrow();
    expect(replaceSavedProgram("5")).toBe(true);
    expect(getData().programHistory[0].text).toBe("12");
    update(d => { d.drafts.program = JSON.stringify("draft"); });
    expect(replaceSavedProgram("12")).toBe(false);
    expect(getData().programText).toBe("5");
  });
});
