import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { exerciseKey, parseLine, parseTarget, parseValue, splitExercises } from "./parse";
import { parseProgram, replaceProgramBlock, timedTotal, withSetTime } from "./program";
import { guidedSteps } from "../components/GuidedBlock";
import { loadKey, progressPoints, unitsOf } from "./progress";
import { adaptSessionBlock, createSession, exercisesOf, indexExercises, lastPerformance, resolveAlias, weeklySummary } from "./sessions";
import { getData, getRecovery, migrate, readBackup, replaceAll, saveRecovery, update } from "./store";
import * as timers from "./timers";

const settings = { defaultRest: 90, skillRest: 150 };
const exercise = (line: string, date = "2026-12-01") => exercisesOf({ ...createSession(date, null, "manual"), lines: [line] });

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  });
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-06T12:00:00Z"));
  timers.resetAllTimers();
  replaceAll(migrate({}));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("canonical durations", () => {
  it("compares minutes, seconds and clock notation in seconds", () => {
    const p = parseLine("Plank 3x [60s] : 1min, 60 seconds, 1:00")!;
    expect(p.values.map(v => [v.num, v.unit, v.cls])).toEqual([[60, "s", "top"], [60, "s", "top"], [60, "s", "top"]]);
    expect(parseTarget("1-2 minutes")).toEqual({ low: 60, high: 120, unit: "s" });
    expect(parseLine("Plank 1x [1:30] : 90s")!.values[0].cls).toBe("top");
    expect(parseValue("0.5 min")?.num).toBe(30);
  });
  it("normalizes paired durations and mixed supersets without losing text", () => {
    const p = parseLine("Plank / Hold 2x [60s / 45s] : 1min/45s, 50s/0.5min")!;
    expect(p.values.map(v => v.cls)).toEqual(["top", "low"]);
    const split = splitExercises(p);
    expect(split[0].values.map(v => v.num)).toEqual([60, 50]);
    expect(split[1].values.map(v => v.num)).toEqual([45, 30]);
    expect(split[0].values[0].txt).toBe("1min");
  });
  it("keeps repeated holds as sets and mobility durations as guided steps", () => {
    const { templates } = parseProgram("## Holds\n- Plank 3x [30s]\nBlock | 4 rounds | rest 1:00\n- Side plank [45s]\n## Mobility\n- Wrists : 1:00\n- Ankles : 0:30 / side", settings);
    expect(templates[0].blocks.map(b => [b.kind, b.sets])).toEqual([["single", 3], ["single", 4]]);
    expect(templates[1].blocks[0].kind).toBe("timed");
  });
});

describe("set timer results", () => {
  const mixed = parseProgram("## Core\nSuperset | 3 rounds\n- Push-ups [8]\n- Plank [30sec]", settings).templates[0];
  it("keeps the suggested reps alongside the measured time in both exercise histories", () => {
    const session = createSession("2026-12-06", mixed);
    const block = session.blocks[0];
    const result = withSetTime(block, "", 1, 30);
    expect(result).toBe("8/30s");
    block.values.push(result);
    expect(exercisesOf(session).map(e => [e.name, e.values[0].txt])).toEqual([["Push-ups", "8"], ["Plank", "30s"]]);
  });
  it("replaces only the timed value when a draft exists", () => {
    expect(withSetTime(mixed.blocks[0], "7", 1, 30)).toBe("7/30s");
    expect(withSetTime(mixed.blocks[0], "6/29s", 1, 26)).toBe("6/26s");
  });
  it("uses the upper rep target even when the timer comes first", () => {
    const exos = [{ name: "Plank", target: "30s" }, { name: "Push-ups", target: "6-8 reps" }];
    expect(withSetTime({ exos }, "", 0, 27)).toBe("27s/8");
  });
  it("leaves unmeasured timers empty and preserves earlier times", () => {
    const exos = [{ name: "Hold", target: "15s" }, { name: "Plank", target: "30s" }];
    const first = withSetTime({ exos }, "", 0, 13);
    expect(first).toBe("13s/");
    expect(withSetTime({ exos }, first, 1, 28)).toBe("13s/28s");
  });
});

describe("comparable exercise history", () => {
  it("filters by load and unit rather than drawing a misleading raw maximum", () => {
    const entries = [...exercise("Pull-ups +10kg 2x [6-8] : 8,7"), ...exercise("Pull-ups +20kg 2x [4-6] : 6,5", "2026-12-05")];
    expect(progressPoints(entries, { metric: "best", side: "all", load: "10", unit: "" }).map(p => p.value)).toEqual([8]);
    expect(progressPoints(entries, { metric: "total", side: "all", load: "20", unit: "" }).map(p => p.value)).toEqual([11]);
    expect(loadKey("+10 kg")).toBe(loadKey("10kg"));
    const mixed = [...exercise("Hold : 1min, 45s"), ...exercise("Hold : 12")];
    expect(unitsOf(mixed)).toEqual(["s", ""]);
    expect(progressPoints(mixed, { metric: "best", side: "all", load: "", unit: "s" }).map(p => p.value)).toEqual([60]);
  });
  it("plots labelled sides and per-side pairs separately", () => {
    const labelled = exercise("Hold 4x [30s] : L 30s, R 25s, G 20s, D 15s");
    expect(progressPoints(labelled, { metric: "total", side: "left", load: "", unit: "s" })[0].value).toBe(50);
    expect(progressPoints(labelled, { metric: "total", side: "right", load: "", unit: "s" })[0].value).toBe(40);
    const pairs = exercise("Pistol 2x [5 / leg] : 5/4, 4/3");
    expect(progressPoints(pairs, { metric: "best", side: "right", load: "", unit: "" })[0].value).toBe(4);
  });
  it("keeps variants distinct and supports reversible aliases and last performance", () => {
    expect(exerciseKey("Pull-ups (rings)")).not.toBe(exerciseKey("Pull-ups (bar)"));
    const d = migrate({});
    const old = { ...createSession("2026-12-01", null, "manual"), lines: ["Pull-ups +10kg : 8"] };
    const latest = { ...createSession("2026-12-05", null, "manual"), lines: ["Tractions +12kg : 7"] };
    const live = createSession("2026-12-06");
    d.sessions.push(old, latest, live);
    d.aliases["pull ups"] = "tractions";
    expect(indexExercises(d.sessions, d.aliases)).toHaveLength(1);
    expect(lastPerformance(d, live, "Pull-ups +10kg")?.load).toBe("+12 kg");
    delete d.aliases["pull ups"];
    expect(indexExercises(d.sessions, d.aliases)).toHaveLength(2);
    expect(resolveAlias("a", { a: "b", b: "a" })).toBe("a");
  });
});

describe("backup validation and recovery", () => {
  it.each([
    { version: 2, sessions: [] },
    { sessions: [{}], settings: { lang: "xx" } },
    { sessions: [{ title: 4 }] },
    { sessions: [{ note: {} }] },
    { sessions: [{ date: "2026-02-30" }] },
    { sessions: [{ blocks: [{ values: [null] }] }] },
    { sessions: [{ blocks: [{ kind: "timed", exos: [{ name: "Yoga", target: "15min" }] }] }] },
    { sessions: [{ activities: [null] }] },
    { sessions: [{ id: "same" }, { id: "same" }] },
    { sessions: [], plan: [{ date: "2026-12-01", templateId: 5 }] },
    { sessions: [], settings: { targetMinutes: 0 } },
  ])("rejects malformed or unsupported backups: %j", raw => {
    expect(() => readBackup(raw)).toThrow();
  });
  it("accepts older partial backups and current data with new optional fields", () => {
    expect(readBackup({ sessions: [{ date: "2026-12-01", lines: ["Squat : 10"] }] }).sessions[0].note).toBe("");
    const d = migrate({ aliases: { a: "b" }, drafts: { program: JSON.stringify("## Draft") }, lastExportAt: Date.now() });
    const session = createSession("2026-12-06");
    session.effort = "hard"; session.finishedAt = Date.now();
    d.sessions.push(session);
    expect(readBackup(JSON.parse(JSON.stringify(d)))).toEqual(d);
  });
  it("keeps a recoverable snapshot of drafts and data before replacement", () => {
    update(d => { d.programText = "## Original"; d.drafts.program = JSON.stringify("## Unsaved edit"); });
    expect(saveRecovery()).toBe(true);
    replaceAll(migrate({ programText: "## Replacement" }));
    const recovery = getRecovery()!;
    expect(recovery.data.programText).toBe("## Original");
    expect(JSON.parse(recovery.data.drafts.program)).toBe("## Unsaved edit");
    replaceAll(recovery.data);
    expect(getData().programText).toBe("## Original");
    expect(JSON.parse(getData().drafts.program)).toBe("## Unsaved edit");
  });
  it("reports failed recovery storage without changing data", () => {
    vi.stubGlobal("localStorage", { setItem: () => { throw new Error("quota"); } });
    expect(saveRecovery()).toBe(false);
    expect(getData().sessions).toEqual([]);
  });
});

describe("program edits and weekly review", () => {
  it("replaces only the selected block, retaining other routines and cues", () => {
    const text = "# Program\n## Pull\nBlock A | rest 1:30\n- Pull-ups 3x [6-8]\n> Keep control.\nBlock B\n- Rows 3x [8]\n## Yoga\n- Yoga : 15 min";
    const block = parseProgram(text, settings).templates[0].blocks[0];
    const changed = { ...block, sets: 4, rest: 120, exos: [{ ...block.exos[0], name: "Pull-ups +12kg" }] };
    const next = replaceProgramBlock(text, settings, "pull", 0, changed)!;
    expect(next).toContain("Block B\n- Rows 3x [8]\n## Yoga\n- Yoga : 15 min");
    expect(parseProgram(next, settings).templates[0].blocks[0]).toMatchObject({ sets: 4, rest: 120, exos: [{ name: "Pull-ups +12kg", cue: "Keep control." }] });
    expect(replaceProgramBlock(text, settings, "missing", 0, changed)).toBeNull();
  });
  it("preserves earlier loads when adapting remaining sets", () => {
    const template = parseProgram("## Pull\n- Pull-ups +10kg 3x [6-8]", settings).templates[0];
    const session = createSession("2026-12-06", template);
    const original = session.blocks[0]; original.values = ["8", "7"];
    const newId = adaptSessionBlock(session, original.id, { ...original, exos: [{ name: "Pull-ups +20kg", target: "4-6" }] });
    expect(session.blocks[0]).toMatchObject({ sets: 2, values: ["8", "7"], exos: [{ name: "Pull-ups +10kg" }] });
    expect(session.blocks[1]).toMatchObject({ id: newId, sets: 1, values: [], exos: [{ name: "Pull-ups +20kg" }] });
    session.blocks[1].values = ["5"];
    const entries = exercisesOf(session);
    expect(entries.map(e => e.load)).toEqual(["+10 kg", "+20 kg"]);
    expect(progressPoints(entries, { metric: "total", side: "all", load: "10", unit: "" })[0].value).toBe(15);
  });
  it("combines multiple matching blocks into one total per session", () => {
    const session = { ...createSession("2026-12-06", null, "manual"), lines: ["Squat : 10,8", "Squat : 6"] };
    expect(progressPoints(exercisesOf(session), { metric: "total", side: "all", load: "", unit: "" }).map(p => p.value)).toEqual([24]);
  });
  it("counts finished training, per-exercise sets, pending plans and measured duration", () => {
    const d = migrate({});
    const done = { ...createSession("2026-12-01", null, "manual"), planId: "done-plan", startedAt: 1000, finishedAt: 601000, lines: ["Pull-ups / Push-ups 2x [6 / 10] : 6/10, 5/8"] };
    const live = { ...createSession("2026-12-02"), planId: "live-plan", lines: ["Squat : 10"] };
    d.sessions.push(done, live);
    d.plan = ["done-plan", "live-plan", "pending-plan"].map(id => ({ id, date: "2026-12-01", templateId: "pull", title: "Pull" }));
    expect(weeklySummary(d, "2026-11-30")).toEqual({ sessions: 1, sets: 4, pending: 2, minutes: 10 });
  });
});

describe("durable timers", () => {
  const advance = (ms: number) => { vi.advanceTimersByTime(ms); timers.tick(); };
  it.each(["", "Block 1 · mobility | rest 0:10\n"])("runs bracketed poses and side switches once from a single start (header %j)", header => {
    const text = `## Yoga\n${header}- Standing [30s]\n> Breathe slowly.\n- Twist [0:20 / side]\n- Rest : 10 s`;
    const template = parseProgram(text, settings).templates[0];
    const session = createSession("2026-12-06", template);
    expect(session.blocks).toHaveLength(1);
    const [block] = session.blocks;
    expect(block).toMatchObject({ kind: "timed", sets: 1, rest: 0 });
    expect(timedTotal(block)).toBe(80);
    replaceAll(migrate({ sessions: [session] }));
    const done = vi.fn();
    timers.startGuided(`${session.id}:${block.id}`, guidedSteps(block), done);
    advance(timers.PREP_SECONDS * 1000);
    expect(timers.guided.steps[timers.guided.index]).toMatchObject({ name: "Standing", cue: "Breathe slowly." });
    advance(30000);
    expect(timers.guided.steps[timers.guided.index].side).toBe("first");
    advance(20000);
    expect(timers.guided.steps[timers.guided.index].side).toBe("second");
    advance(20000);
    expect(timers.guided.steps[timers.guided.index].name).toBe("Rest");
    advance(10000);
    expect(done).toHaveBeenCalledExactlyOnceWith(80);
    expect(getData().sessions[0].blocks[0].values).toEqual(["1:20"]);
  });
  const setup = () => {
    const tpl = parseProgram("## Holds\n- Plank 3x [30s]\n## Yoga\n- Yoga : 1 min", settings).templates;
    const session = createSession("2026-12-06", tpl[0]);
    replaceAll(migrate({ sessions: [session], activeId: session.id }));
    return { session, key: `${session.id}:${session.blocks[0].id}:0`, tpl };
  };
  it("prepares, pauses, resumes and completes a countdown without logging an unconfirmed set", () => {
    const { key } = setup();
    timers.startSetTimer(key, 30);
    advance(3000); expect(timers.setTimerElapsed()).toBe(0);
    advance(5000); timers.toggleSetTimer();
    advance(120000); expect(timers.setTimerElapsed()).toBe(5);
    timers.toggleSetTimer(); advance(25000);
    expect(timers.setTimer?.stoppedAt).not.toBeNull();
    expect(timers.setTimerElapsed()).toBe(30);
    expect(getData().sessions[0].blocks[0].values).toEqual([]);
  });
  it("restores a paused countdown from its stored timestamps", () => {
    const { key } = setup();
    timers.startSetTimer(key, 30); advance(8000); timers.toggleSetTimer();
    const stored = localStorage.getItem("lightgym:timers:v1")!;
    timers.cancelSetTimer(); advance(60000);
    localStorage.setItem("lightgym:timers:v1", stored);
    timers.restoreTimers();
    expect(timers.setTimer?.key).toBe(key);
    expect(timers.setTimerElapsed()).toBe(5);
    timers.toggleSetTimer(); advance(25000);
    expect(timers.setTimerElapsed()).toBe(30);
  });
  it("recovers a guided block without a React callback and records its scheduled duration once", () => {
    const { tpl } = setup();
    const session = createSession("2026-12-06", tpl[1]);
    replaceAll(migrate({ sessions: [session] }));
    const key = `${session.id}:${session.blocks[0].id}`;
    const callback = vi.fn();
    timers.startGuided(key, [{ name: "Yoga", seconds: 60 }], callback);
    const stored = localStorage.getItem("lightgym:timers:v1")!;
    timers.cancelGuided();
    localStorage.setItem("lightgym:timers:v1", stored); timers.restoreTimers();
    advance(300000);
    expect(getData().sessions[0].blocks[0].values).toEqual(["1:00"]);
    expect(callback).not.toHaveBeenCalled();
    timers.tick(); expect(getData().sessions[0].blocks[0].values).toHaveLength(1);
  });
  it("restores rest and interval timers and catches up elapsed rounds", () => {
    timers.startRest(90);
    timers.selectPreset({ id: "custom", work: 10, rest: 5, rounds: 2 });
    timers.toggleChrono();
    const stored = localStorage.getItem("lightgym:timers:v1")!;
    timers.resetAllTimers();
    localStorage.setItem("lightgym:timers:v1", stored); timers.restoreTimers();
    advance(30000);
    expect(timers.chrono.phase).toBe("done");
    expect(timers.rest?.end).toBe(Date.now() + 60000);
  });
  it("stops a hold stopwatch early and cancels all timers belonging to a finished session", () => {
    const { session, key } = setup();
    timers.startSetTimer(key, 30, "stopwatch"); advance(15500);
    timers.finishSetTimer(); expect(timers.setTimerElapsed()).toBe(12.5);
    timers.cancelSessionTimers(session.id); expect(timers.setTimer).toBeNull();
  });
});
