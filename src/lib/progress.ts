import { canonicalUnit, parseTarget, type Value } from "./parse";
import type { DatedExercise } from "./sessions";

export type Metric = "best" | "total";
export type Side = "all" | "left" | "right";
export interface ProgressPoint { date: string; value: number; load: string; sessionId: string }
const valueUnit = (v: Value, entry: DatedExercise) => canonicalUnit(v.unit || parseTarget(entry.targetTxt)?.unit || "").unit;
export const loadKey = (load: string | null) => load === null ? "" : String(Number.parseFloat(load.replace(/\s|kg/g, "").replace(",", ".")));
export function unitsOf(entries: DatedExercise[]): string[] {
  return [...new Set(entries.flatMap(e => e.values.filter(v => v.kind !== "txt").map(v => valueUnit(v, e))))];
}
/** Compare a single unit and load; per-side pairs follow the notebook's left/right order. */
export function progressPoints(entries: DatedExercise[], options: { metric: Metric; side: Side; unit: string; load: string }): ProgressPoint[] {
  const groups = new Map<string, { entry: DatedExercise; values: number[] }>();
  for (const e of entries.filter(e => loadKey(e.load) === options.load)) {
    const values = e.values.flatMap(v => {
      if (valueUnit(v, e) !== options.unit) return [];
      if (v.kind === "pair" && v.pair) return options.side === "left" ? [v.pair[0]] : options.side === "right" ? [v.pair[1]] : [...v.pair];
      if (v.kind !== "num" || v.num === undefined) return [];
      if (options.side === "left" && v.side !== "G" && v.side !== "L") return [];
      if (options.side === "right" && v.side !== "D" && v.side !== "R") return [];
      return [v.num];
    });
    if (values.length) {
      const key = `${e.sessionId}:${e.date}`;
      const group = groups.get(key) ?? { entry: e, values: [] };
      group.values.push(...values);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ entry: e, values }) => ({ date: e.date, value: options.metric === "best" ? Math.max(...values) : values.reduce((a, b) => a + b, 0), load: e.load ?? "", sessionId: e.sessionId }));
}
