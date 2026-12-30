import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { disconnectNotion, planNotion, retryNotion, setNotionSync } from "./notion";
import { createSession } from "./sessions";
import { getData, migrate, replaceAll, update } from "./store";

describe("Notion reconciliation", () => {
  const connection = { source: "source", name: "Training", lang: "en" as const, ignored: [], rows: [] };
  const make = (id: string) => ({ ...createSession("2026-03-10", null, "manual"), id, note: "session note" });

  it("queues only eligible completed workouts and separates same-day sessions", async () => {
    const old = make("old");
    const a = make("a");
    const b = make("b");
    a.lines.push("Plank 3x: 20s,25s,30s");
    a.activities.push({ id: "bike", type: "bike", label: "Bike 5 km" });
    a.effort = "hard";
    const plan = await planNotion({ ...connection, ignored: [old.id] },
      [old, a, b, { ...make("open"), status: "live" }, { ...make("empty"), note: "" }]);
    expect(plan.history).toBe(1);
    expect(plan.writes.map(w => w.payload.id)).toEqual(["a", "b"]);
    const body = plan.writes[0].payload.markdown;
    for (const text of ["20s,25s,30s", "Bike 5 km", "Hard", a.note]) expect(body).toContain(text);
  });

  it("detects offline edits, missing acknowledgments and removals after a restore", async () => {
    const session = make("a");
    const { writes } = await planNotion(connection, [session]);
    const row = { id: "a", title: "Session A", hash: writes[0].hash, archive: false };
    const paired = { ...connection, rows: [row] };
    expect((await planNotion(paired, [session])).writes).toHaveLength(0);
    expect((await planNotion(paired, [{ ...session, date: "2026-03-11" }])).writes).toHaveLength(1);
    expect((await planNotion({ ...paired, rows: [{ ...row, hash: "" }] }, [session])).writes).toHaveLength(1);
    expect((await planNotion(paired, [])).archives).toEqual([row]);
    expect((await planNotion(paired, [{ ...session, status: "live" }])).archives).toHaveLength(0);
  });

  const data = { programText: "## Pull\nBlock | rest 1:30\n- Row +10kg 3x [8]\n> Slow", programUpdatedAt: Date.parse("2026-03-10T10:01:00Z") };
  it("keeps existing pairings private until enabled, then publishes only saved text", async () => {
    const saved = { ...data, drafts: { program: "draft" }, context: "private" };
    expect((await planNotion(connection, [], saved)).program).toBeNull();
    const enabled = { ...connection, syncProgram: true, lang: "fr" as const };
    const { program } = await planNotion(enabled, [], saved);
    expect(program?.payload).toEqual({
      id: "lightgym:current-program", title: "LightGym — Programme actuel",
      markdown: "**Dernière modification** · 2026-03-10 10:01 UTC\n\n" + data.programText,
    });
    const paired = { ...enabled, programHash: program!.hash };
    expect((await planNotion(paired, [], saved)).program).toBeNull();
    const edit = await planNotion(paired, [], { programText: "## Legs" });
    expect(edit.program?.payload.id).toBe(program!.payload.id);
    expect(edit.program?.hash).not.toBe(program!.hash);
    expect(edit.program?.payload.markdown).toBe("## Legs");
    expect(await planNotion(paired, [], { programText: "  " })).toMatchObject({ program: null, archives: [] });
  });

  it("can pause either category without including the program in workout archives", async () => {
    const c = { ...connection, syncProgram: true, rows: [{ id: "old", title: "Workout", archive: true, hash: "x" }] };
    const onlyProgram = await planNotion({ ...c, syncSessions: false }, [make("new")], data);
    expect(onlyProgram).toMatchObject({ writes: [], archives: [], program: { payload: { title: "LightGym — Current program" } } });
    const onlySessions = await planNotion({ ...c, syncProgram: false }, [make("new")], data);
    expect(onlySessions.program).toBeNull();
    expect(onlySessions.writes).toHaveLength(1);
    expect(onlySessions.archives).toEqual(c.rows);
    await expect(planNotion(c, [make("lightgym:current-program")], data)).rejects.toThrow("duplicate");
  });
});

describe("Notion program delivery", () => {
  const key = "lightgym:notion:v1";
  const source = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const page = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const remote = vi.fn<typeof fetch>();
  const ok = (value: unknown) => Response.json(value);
  let lock: Promise<void>;
  const flush = async (ms = 0) => {
    vi.advanceTimersByTime(ms);
    // The sync worker handles a rejected lock request and schedules its retry.
    await Promise.allSettled([lock]);
  };
  const connection = () => JSON.parse(localStorage.getItem(key)!);
  beforeEach(() => {
    vi.useFakeTimers();
    remote.mockReset();
    vi.stubGlobal("fetch", remote);
    vi.stubGlobal("navigator", { onLine: true, locks: {
      request: (name: string, fn: (lock: Lock) => Promise<void>) => (lock = fn({ name, mode: "exclusive" })),
    } });
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => values.get(k) ?? null,
      setItem: (k: string, v: string) => values.set(k, v),
      removeItem: (k: string) => values.delete(k),
    });
    localStorage.setItem(key, JSON.stringify({ source, name: "Test", token: "test", lang: "en", ignored: [], rows: [] }));
    replaceAll(migrate({ programText: "## Core" }));
  });
  afterEach(async () => {
    await disconnectNotion();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("resumes offline changes, tracks saved edits only, and reuses the same page", async () => {
    Object.assign(navigator, { onLine: false });
    await setNotionSync("syncProgram", true);
    await flush();
    expect(connection()).toMatchObject({ syncProgram: true, token: "test", rows: [] });
    expect(remote).not.toHaveBeenCalled();
    Object.assign(navigator, { onLine: true });
    remote.mockResolvedValueOnce(ok({ results: [] })).mockResolvedValueOnce(ok({}));
    retryNotion();
    await flush();
    expect(connection().programHash).toBeTruthy();
    expect(remote.mock.calls[1][1]?.body).toContain("## Core");
    update(d => { d.drafts.program = JSON.stringify("private draft"); });
    await flush(1100);
    expect(remote).toHaveBeenCalledTimes(2);
    expect(getData().programUpdatedAt).toBeUndefined();
    update(d => { d.programText = "## New"; });
    expect(getData().programUpdatedAt).toBe(Date.now());
    remote.mockResolvedValueOnce(ok({ results: [{ id: page }] })).mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({}));
    retryNotion();
    await flush();
    expect(remote.mock.calls[2][1]?.body).toEqual(remote.mock.calls[0][1]?.body);
    expect(remote.mock.calls[4][0]).toContain("pages/" + page + "/markdown");
    const content = String(remote.mock.calls[4][1]?.body);
    expect(content).toContain("## New");
    expect(content).not.toContain("private draft");
    expect(connection().rows).toEqual([]);
  });

  it("pulls after an offline edit without echoing it to Notion or checking each draft", async () => {
    const original = "## Core\n- Plank [30s]";
    const next = original.replace("30s", "45s");
    update(d => { d.programText = original; });
    await setNotionSync("twoWay", true);
    remote.mockResolvedValueOnce(ok({ results: [{ id: page }] })).mockResolvedValueOnce(ok({ markdown: original }));
    await setNotionSync("syncProgram", true);
    await flush();
    expect(connection()).toMatchObject({ twoWay: true, syncProgram: true });
    expect(connection().programBase).toBeTruthy();
    Object.assign(navigator, { onLine: false });
    retryNotion();
    await flush();
    expect(remote).toHaveBeenCalledTimes(2);
    Object.assign(navigator, { onLine: true });
    remote.mockResolvedValueOnce(ok({ results: [{ id: page }] })).mockResolvedValueOnce(ok({ markdown: next }));
    retryNotion();
    await flush();
    expect(getData().programText).toBe(next);
    update(d => { d.drafts.program = JSON.stringify("unsaved"); });
    await flush(1100);
    expect(remote).toHaveBeenCalledTimes(4);
    expect(connection().rows).toEqual([]);
  });

  it("does not block workout uploads on a program conflict", async () => {
    update(d => {
      d.programText = "## Core\n- Plank [30s]";
      d.sessions.push({ ...createSession("2026-03-10", null, "manual"), id: "one", note: "done" });
    });
    await setNotionSync("twoWay", true);
    remote.mockResolvedValueOnce(ok({ results: [{ id: page }] })).mockResolvedValueOnce(ok({ markdown: "## Core\n- Plank [45s]" }))
      .mockResolvedValueOnce(ok({ results: [] })).mockResolvedValueOnce(ok({}));
    await setNotionSync("syncProgram", true);
    await flush();
    await flush(1100);
    expect(connection().rows).toMatchObject([{ id: "one" }]);
    expect(connection().programBase).toBeUndefined();
    expect(getData().programText).toContain("30s");
    expect(remote).toHaveBeenCalledTimes(4);
  });

  it("looks up the page again after a lost creation response", async () => {
    remote.mockResolvedValueOnce(ok({ results: [] })).mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(ok({ results: [{ id: page }] })).mockResolvedValueOnce(ok({})).mockResolvedValueOnce(ok({}));
    await setNotionSync("syncProgram", true);
    await flush();
    expect(connection().programHash).toBe("");
    await flush(3000);
    expect(connection().programHash).toBeTruthy();
    expect(remote.mock.calls.filter(([url]) => String(url).endsWith("/pages"))).toHaveLength(1);
    expect(remote.mock.calls[4][0]).toContain("pages/" + page + "/markdown");
  });

  it("keeps workout delivery running when Notion rejects the program", async () => {
    update(d => { d.sessions.push({ ...createSession("2026-03-10", null, "manual"), id: "one", note: "done" }); });
    remote.mockResolvedValueOnce(new Response("", { status: 400 }))
      .mockResolvedValueOnce(ok({ results: [] })).mockResolvedValueOnce(ok({}));
    await setNotionSync("syncProgram", true);
    await flush();
    await flush(1100);
    expect(connection()).toMatchObject({ programHash: "", rows: [{ id: "one" }] });
    await flush(1100);
    expect(remote).toHaveBeenCalledTimes(3);
  });
});
