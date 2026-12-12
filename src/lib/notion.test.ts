import { describe, expect, it } from "vitest";
import { planNotion } from "./notion";
import { createSession } from "./sessions";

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
});
