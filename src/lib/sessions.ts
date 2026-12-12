import type { Activity } from "./activities";
import { addDays, dayLabel, ddmm, type Lang, mondayOf } from "./dates";
import type { ImportedDay } from "./importer";
import { type ExerciseEntry, exerciseKey, parseLine, splitExercises } from "./parse";
import type { Template } from "./program";
import { type Block, type Data, type PlanItem, type Session, uid } from "./store";

export function createSession(date: string, template?: Template | null, source: Session["source"] = "live", planId?: string): Session {
  return {
    planId,
    id: uid(),
    date,
    title: template?.title ?? "",
    blocks: (template?.blocks ?? []).map<Block>((b) => ({ ...b, exos: b.exos.map((e) => ({ ...e })), id: uid(), values: [], skipped: false })),
    lines: [],
    activities: [],
    note: "",
    status: source === "live" ? "live" : "done",
    startedAt: source === "live" ? Date.now() : undefined,
    source,
  };
}

/** Lignes au format carnet, blocs remplis puis lignes libres. */
export function sessionLines(s: Session): string[] {
  const out: string[] = [];
  for (const b of s.blocks) {
    if (!b.values.length) continue;
    if (b.kind === "timed") {
      out.push(`${b.label} : ${b.values.join(", ")}`);
      continue;
    }
    const name = b.exos.map((e) => e.name).join(" / ");
    const targets = b.exos.map((e) => e.target);
    const target = targets.some(Boolean) ? ` [${targets.join(" / ")}]` : "";
    out.push(`${name} ${b.sets}x${target} : ${b.values.join(", ")}`);
  }
  return out.concat(s.lines);
}

export const hasTraining = (s: Session) => sessionLines(s).length > 0;
export const isEmpty = (s: Session) => !hasTraining(s) && !s.activities.length && !s.note.trim();

export function sessionsBetween(data: Data, from: string, to: string): Session[] {
  return data.sessions.filter((s) => s.date >= from && s.date <= to).sort((a, b) => a.date.localeCompare(b.date));
}

/** Ouvre une séance en cours ; celles restées en cours sont terminées, ou retirées si elles sont vides. */
export function beginSession(data: Data, s: Session): void {
  data.sessions = data.sessions.filter((x) => x.status !== "live" || !isEmpty(x));
  for (const x of data.sessions) if (x.status === "live") { x.status = "done"; x.finishedAt = Date.now(); }
  data.sessions.push(s);
  data.activeId = s.id;
}

/** Change la date d'une séance ; son bloc planifié la suit. */
export function moveSession(data: Data, id: string, date: string): void {
  const s = data.sessions.find((x) => x.id === id);
  if (!s) return;
  s.date = date;
  const p = s.planId ? data.plan.find((x) => x.id === s.planId) : undefined;
  if (p) p.date = date;
}

export type ImportChoice = "add" | "replace" | "skip";

/** Enregistre les journées importées. Les dates à remplacer sont vidées avant tout ajout, pour garder plusieurs journées d'une même date. */
export function applyImport(data: Data, days: ImportedDay[], choices: ImportChoice[]): number {
  const replaced = new Set(days.filter((_, i) => choices[i] === "replace").map((d) => d.date));
  data.sessions = data.sessions.filter((s) => !replaced.has(s.date) || s.status === "live");
  let added = 0;
  days.forEach((day, i) => {
    if (choices[i] === "skip") return;
    data.sessions.push({ ...createSession(day.date, null, "import"), title: day.title, lines: day.lines, activities: day.activities, note: day.note });
    added++;
  });
  return added;
}

/** Session du jour qui reçoit une activité ajoutée hors séance. */
export function addActivityTo(data: Data, date: string, activity: Activity): void {
  const existing = data.sessions.find((s) => s.date === date && s.status === "live") ?? data.sessions.find((s) => s.date === date);
  if (existing) existing.activities.push(activity);
  else data.sessions.push({ ...createSession(date, null, "manual"), activities: [activity] });
}

export interface DatedExercise extends ExerciseEntry {
  date: string;
  sessionId: string;
}

export function exercisesOf(s: Session): DatedExercise[] {
  return sessionLines(s).flatMap((l) => {
    const p = parseLine(l);
    return p ? splitExercises(p).map((e) => ({ ...e, date: s.date, sessionId: s.id })) : [];
  });
}

export interface ExerciseIndex {
  key: string;
  name: string;
  entries: DatedExercise[];
}

export function indexExercises(sessions: Session[], aliases: Record<string, string> = {}): ExerciseIndex[] {
  const map = new Map<string, ExerciseIndex>();
  const sorted = [...sessions].sort((a, b) => a.date.localeCompare(b.date));
  for (const s of sorted) {
    for (const e of exercisesOf(s)) {
      if (!e.key || !e.values.length) continue;
      const key = resolveAlias(e.key, aliases);
      const item = map.get(key) ?? { key, name: e.name, entries: [] };
      item.name = e.name;
      item.entries.push(e);
      map.set(key, item);
    }
  }
  return [...map.values()].sort((a, b) => b.entries[b.entries.length - 1].date.localeCompare(a.entries[a.entries.length - 1].date));
}

/* ---------- Planning ---------- */

export const sessionForPlan = (data: Data, planId: string) => data.sessions.find((s) => s.planId === planId);

/** Blocs planifiés un jour donné, dans l'ordre d'ajout. */
export const planOn = (data: Data, date: string): PlanItem[] => data.plan.filter((p) => p.date === date);

/** Blocs planifiés pas encore commencés. */
export const pendingPlanOn = (data: Data, date: string): PlanItem[] => planOn(data, date).filter((p) => !sessionForPlan(data, p.id));

export type PlanRepeat = "once" | "weekdays" | "everyday";

/** Planifie un bloc ; "weekdays" et "everyday" couvrent la semaine (lundi-dimanche) de la date choisie, à partir de cette date. */
export function addPlan(data: Data, date: string, template: Pick<Template, "id" | "title">, repeat: PlanRepeat = "once"): number {
  const monday = mondayOf(date);
  const dates = repeat === "once"
    ? [date]
    : Array.from({ length: repeat === "weekdays" ? 5 : 7 }, (_, i) => addDays(monday, i)).filter((d) => d >= date);
  let added = 0;
  for (const d of dates) {
    if (data.plan.some((p) => p.date === d && p.templateId === template.id)) continue;
    data.plan.push({ id: uid(), date: d, templateId: template.id, title: template.title });
    added++;
  }
  return added;
}

/** Place sur la semaine les blocs du programme dont le titre commence par un jour (la « semaine type »). */
export function fillWeekFromProgram(data: Data, monday: string, templates: Template[]): number {
  let added = 0;
  for (const t of templates) {
    if (t.weekday === null) continue;
    added += addPlan(data, addDays(monday, t.weekday), t);
  }
  return added;
}

export function movePlan(data: Data, planId: string, date: string): void {
  const p = data.plan.find((x) => x.id === planId);
  if (!p) return;
  p.date = date;
  // Une séance déjà commencée suit son bloc.
  const s = data.sessions.find((x) => x.planId === planId);
  if (s) s.date = date;
}

export function removePlan(data: Data, planId: string): void {
  data.plan = data.plan.filter((p) => p.id !== planId);
  for (const s of data.sessions) if (s.planId === planId) s.planId = undefined;
}

/* ---------- Markdown ---------- */

// Libellés des exports. Les deux formes se réimportent (voir importer.ts).
const MD: Record<Lang, { weekOf: string; other: string; note: string; none: string; context: string; program: string; trends: string; request: string }> = {
  fr: {
    weekOf: "Semaine du", other: "Autre :", note: "Note :", none: "Aucune séance enregistrée.",
    context: "Contexte", program: "Programme en cours",
    trends: "Historique des exercices de la semaine (5 dernières séances)", request: "Demande",
  },
  en: {
    weekOf: "Week of", other: "Other:", note: "Note:", none: "No session logged.",
    context: "Context", program: "Current program",
    trends: "History of this week's exercises (last 5 sessions)", request: "Request",
  },
};

export function sessionMarkdown(s: Session, lang: Lang): string {
  const t = MD[lang];
  let md = `## ${dayLabel(s.date, lang)}${s.title ? ` — ${s.title}` : ""}\n\n`;
  const lines = sessionLines(s);
  lines.forEach((l) => (md += `* ${l}\n`));
  if (s.activities.length) md += `${lines.length ? "\n" : ""}${t.other}\n${s.activities.map((a) => `- ${a.label}`).join("\n")}\n`;
  if (s.note.trim()) md += `\n${t.note} ${s.note.trim()}\n`;
  return md;
}

export function weekMarkdown(data: Data, monday: string, lang: Lang = "fr"): string {
  const sessions = sessionsBetween(data, monday, addDays(monday, 6)).filter((s) => !isEmpty(s));
  let md = `# ${MD[lang].weekOf} ${ddmm(monday)}\n`;
  for (const s of sessions) md += `\n${sessionMarkdown(s, lang)}`;
  if (!sessions.length) md += `\n${MD[lang].none}\n`;
  return md;
}

export function allMarkdown(data: Data, lang: Lang = "fr"): string {
  const mondays = [...new Set(data.sessions.filter((s) => !isEmpty(s)).map((s) => mondayOf(s.date)))].sort();
  return mondays.map((m) => weekMarkdown(data, m, lang)).join("\n");
}

/* ---------- Prompt de bilan ---------- */

export interface PromptOptions {
  monday: string;
  context: boolean;
  program: boolean;
  trends: boolean;
  week: boolean;
  question: string;
  lang?: Lang;
}

export function trendsText(data: Data, monday: string, maxPoints = 5): string {
  const end = addDays(monday, 6);
  const weekKeys = new Set(sessionsBetween(data, monday, end).flatMap(exercisesOf).filter((e) => e.values.length).map((e) => resolveAlias(e.key, data.aliases)));
  if (!weekKeys.size) return "";
  const index = indexExercises(data.sessions.filter((s) => s.date <= end), data.aliases);
  const rows = index
    .filter((i) => weekKeys.has(i.key))
    .map((i) => {
      const pts = i.entries.slice(-maxPoints).map((e) => {
        const meta = [e.load, e.sets ? `${e.sets}x` : null, e.targetTxt ? `[${e.targetTxt}]` : null].filter(Boolean).join(" ");
        return `${ddmm(e.date)} ${meta ? meta + " " : ""}${e.values.map((v) => (v.side ? v.side + " " : "") + v.txt).join(",")}`;
      });
      return `- ${i.name} : ${pts.join(" · ")}`;
    });
  return rows.join("\n");
}

export function buildPrompt(data: Data, o: PromptOptions): string {
  const lang = o.lang ?? "fr";
  const t = MD[lang];
  const parts: string[] = [];
  if (o.context && data.context.trim()) parts.push(`## ${t.context}\n${data.context.trim()}`);
  if (o.program && data.programText.trim()) parts.push(`## ${t.program}\n${data.programText.trim().replace(/^#\s.*\n?/m, "")}`);
  if (o.trends) {
    const tr = trendsText(data, o.monday);
    if (tr) parts.push(`## ${t.trends}\n${tr}`);
  }
  if (o.week) parts.push(weekMarkdown(data, o.monday, lang).replace(/^# /, "## "));
  if (o.question.trim()) parts.push(`## ${t.request}\n${o.question.trim()}`);
  return parts.join("\n\n");
}


export function resolveAlias(key: string, aliases: Record<string, string>): string {
  const seen = new Set<string>();
  let current = key;
  while (Object.hasOwn(aliases, current) && aliases[current]) {
    if (seen.has(current)) return key;
    seen.add(current);
    current = aliases[current];
  }
  return current;
}

export function lastPerformance(data: Data, session: Session, name: string): DatedExercise | undefined {
  const key = resolveAlias(exerciseKey(name), data.aliases);
  return indexExercises(data.sessions.filter(s => s.id !== session.id && s.status === "done" && s.date <= session.date), data.aliases)
    .find(item => item.key === key)?.entries.at(-1);
}

export function weeklySummary(data: Data, monday: string) {
  const end = addDays(monday, 6);
  const sessions = sessionsBetween(data, monday, end).filter(s => s.status === "done");
  return {
    sessions: sessions.filter(hasTraining).length,
    sets: sessions.flatMap(exercisesOf).reduce((n, e) => n + e.values.filter(v => v.kind !== "txt").length, 0),
    pending: data.plan.filter(p => p.date >= monday && p.date <= end && !data.sessions.some(s => s.planId === p.id && s.status === "done")).length,
    minutes: Math.round(sessions.reduce((n, s) => n + (s.finishedAt && s.startedAt ? Math.max(0, s.finishedAt - s.startedAt) / 60000 : 0), 0)),
  };
}


/** Preserve the parameters of logged sets when adapting the remainder of a live block. */
export function adaptSessionBlock(session: Session, blockId: string, adapted: Block): string | null {
  const index = session.blocks.findIndex(b => b.id === blockId);
  if (index < 0) return null;
  const original = session.blocks[index];
  if (original.values.length) {
    const id = uid();
    const remaining = Math.max(1, adapted.sets - original.values.length);
    original.sets = original.values.length;
    session.blocks.splice(index + 1, 0, { ...adapted, id, sets: remaining, values: [], skipped: false });
    return id;
  }
  session.blocks[index] = { ...adapted, id: blockId, values: original.values };
  return blockId;
}
