// État de l'application, stocké sur l'appareil (localStorage).

import { type SetStateAction, useSyncExternalStore } from "react";
import { type Activity, LEGACY_TYPES } from "./activities";
import type { BlockDef } from "./program";

export interface Block extends BlockDef {
  id: string;
  values: string[];
  skipped: boolean;
}

export interface Session {
  id: string;
  date: string;
  title: string;
  blocks: Block[];
  lines: string[];
  activities: Activity[];
  note: string;
  status: "live" | "done";
  startedAt?: number;
  finishedAt?: number;
  effort?: "easy" | "normal" | "hard";
  source: "live" | "import" | "manual";
  /** Élément du planning dont la séance est issue. */
  planId?: string;
}

/** Un bloc du programme placé sur un jour. Fait dès qu'une séance porte son id. */
export interface PlanItem {
  id: string;
  date: string;
  templateId: string;
  /** Titre au moment de la planification, affiché si le bloc disparaît du programme. */
  title: string;
}

export type LangSetting = "auto" | "fr" | "en";

export interface Settings {
  defaultRest: number;
  skillRest: number;
  targetMinutes: number;
  lang: LangSetting;
}

export interface Data {
  version: 1;
  sessions: Session[];
  plan: PlanItem[];
  programText: string;
  programUpdatedAt?: number;
  programFromNotion?: boolean;
  programHistory: ProgramVersion[];
  context: string;
  /** Demande du prompt de bilan ; null = demande par défaut dans la langue de l'interface. */
  question: string | null;
  settings: Settings;
  activeId: string | null;
  aliases: Record<string, string>;
  drafts: Record<string, string>;
  lastExportAt?: number;
}

export interface ProgramVersion { text: string; at: number; fromNotion: boolean }
const historyLimit = 10;

const KEY = "lightgym:v1";

export const DEFAULT_SETTINGS: Settings = { defaultRest: 90, skillRest: 150, targetMinutes: 40, lang: "auto" };

const emptyData = (): Data => ({
  version: 1,
  sessions: [],
  plan: [],
  programText: "",
  programHistory: [],
  context: "",
  question: null,
  settings: { ...DEFAULT_SETTINGS },
  activeId: null,
  aliases: {},
  drafts: {},
});

export const uid = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);

const arr = <T,>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);

function normalizeSession(s: Partial<Session>): Session {
  return {
    id: s.id || uid(),
    date: s.date || "1970-01-01",
    title: s.title ?? "",
    blocks: arr<Block>(s.blocks).map((b) => ({
      ...b,
      id: b.id || uid(),
      label: b.label ?? "",
      kind: b.kind ?? "single",
      sets: validNumber(b.sets, 1) && Number.isInteger(b.sets) ? b.sets : 1,
      rest: validNumber(b.rest, 0) ? b.rest : 0,
      tag: (b.tag as string) === "noyau" ? "core" : b.tag,
      values: arr<string>(b.values),
      skipped: !!b.skipped,
      exos: arr(b.exos),
    })),
    lines: arr<string>(s.lines),
    activities: arr<Activity>(s.activities).map((a) => ({ ...a, id: a.id || uid(), type: LEGACY_TYPES[a.type] ?? a.type })),
    note: s.note ?? "",
    status: s.status === "live" ? "live" : "done",
    startedAt: s.startedAt,
    finishedAt: s.finishedAt,
    effort: s.effort,
    source: s.source ?? "manual",
    planId: s.planId,
  };
}

/** Accepte une sauvegarde partielle ou ancienne et la complète. */
export function migrate(raw: unknown): Data {
  const d = (isRecord(raw) ? raw : {}) as Partial<Data>;
  const base = emptyData();
  return {
    version: 1,
    sessions: arr<Partial<Session>>(d.sessions).map(normalizeSession),
    plan: arr<Partial<PlanItem>>(d.plan)
      .filter((p) => p.date && p.templateId)
      .map((p) => ({ id: p.id || uid(), date: p.date!, templateId: p.templateId!, title: p.title ?? "" })),
    programText: typeof d.programText === "string" ? d.programText : base.programText,
    programUpdatedAt: validNumber(d.programUpdatedAt, 0) ? d.programUpdatedAt : undefined,
    programFromNotion: d.programFromNotion === true,
    programHistory: arr<ProgramVersion>(d.programHistory).filter(isProgramVersion).slice(0, historyLimit),
    context: typeof d.context === "string" ? d.context : base.context,
    question: typeof d.question === "string" ? d.question : null,
    settings: {
      defaultRest: validNumber(d.settings?.defaultRest, 0) ? d.settings!.defaultRest : base.settings.defaultRest,
      skillRest: validNumber(d.settings?.skillRest, 0) ? d.settings!.skillRest : base.settings.skillRest,
      targetMinutes: validNumber(d.settings?.targetMinutes, 1) ? d.settings!.targetMinutes : base.settings.targetMinutes,
      lang: ["fr", "en", "auto"].includes(d.settings?.lang ?? "") ? d.settings!.lang : "auto",
    },
    activeId: typeof d.activeId === "string" ? d.activeId : null,
    aliases: stringRecord(d.aliases),
    drafts: stringRecord(d.drafts),
    lastExportAt: validNumber(d.lastExportAt, 0) ? d.lastExportAt : undefined,
  };
}

function load(): Data {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return readBackup(migrate(JSON.parse(raw)));
  } catch {
    try {
      const original = localStorage.getItem(KEY);
      if (original) localStorage.setItem("lightgym:unreadable", original);
    } catch { /* storage unavailable */ }
  }
  return emptyData();
}

let data: Data = typeof localStorage === "undefined" ? emptyData() : load();
let saveFailed = false;
const listeners = new Set<() => void>();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
    saveFailed = false;
  } catch {
    saveFailed = true;
  }
}

function recordProgramChange(draft: Data, fromNotion = false, at = Date.now()) {
  if (draft.programText === data.programText) return;
  if (data.programText.trim()) {
    draft.programHistory.unshift({ text: data.programText, at: data.programUpdatedAt ?? Date.now(), fromNotion: !!data.programFromNotion });
    draft.programHistory = draft.programHistory.slice(0, historyLimit);
  }
  draft.programUpdatedAt = draft.programText.trim() ? at : undefined;
  draft.programFromNotion = fromNotion;
}

export function hasProgramDraft(d: Data) {
  try { return d.drafts.program !== undefined && JSON.parse(d.drafts.program) !== d.programText; }
  catch { return true; }
}

// Imports and restores must persist the previous version before replacing it in memory.
export function replaceSavedProgram(text: string, fromNotion = false, at?: number) {
  if (hasProgramDraft(data) || saveFailed) return false;
  const draft = structuredClone(data);
  draft.programText = text;
  delete draft.drafts.program;
  recordProgramChange(draft, fromNotion, at);
  try { localStorage.setItem(KEY, JSON.stringify(draft)); }
  catch { return false; }
  data = draft;
  listeners.forEach(l => l());
  return true;
}

export function update(fn: (draft: Data) => void): void {
  const draft = structuredClone(data);
  fn(draft);
  recordProgramChange(draft);
  data = draft;
  persist();
  listeners.forEach((l) => l());
}

export function replaceAll(next: Data): void {
  data = migrate(next);
  persist();
  listeners.forEach((l) => l());
}

export const subscribeData = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const getData = () => data;
/** Vrai quand le dernier enregistrement a échoué (stockage plein ou bloqué). */
export const getSaveFailed = () => saveFailed;
export const useData = () => useSyncExternalStore(subscribeData, getData);

// Synchronise les onglets ouverts en parallèle.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      data = readBackup(migrate(JSON.parse(e.newValue)));
      listeners.forEach((l) => l());
    } catch {
      /* ignore */
    }
  });
}

/** Demande au navigateur de ne pas effacer les données (utile sur iOS). */
export async function requestPersistence(): Promise<boolean | null> {
  try {
    if (navigator.storage?.persist) return await navigator.storage.persist();
  } catch {
    /* ignore */
  }
  return null;
}


function isRecord(x: unknown): x is Record<string, unknown> { return !!x && typeof x === "object" && !Array.isArray(x); }
function validNumber(x: unknown, min: number): x is number { return typeof x === "number" && Number.isFinite(x) && x >= min; }
function isProgramVersion(v: unknown): v is ProgramVersion {
  return isRecord(v) && typeof v.text === "string" && validNumber(v.at, 0) && typeof v.fromNotion === "boolean";
}
function stringRecord(x: unknown): Record<string, string> { return isRecord(x) ? Object.fromEntries(Object.entries(x).filter((entry): entry is [string, string] => typeof entry[1] === "string")) : {}; }

/** Validate provided fields, while accepting missing fields in older backups. */
export function readBackup(raw: unknown): Data {
  const fail = (): never => { throw new Error("Invalid LightGym backup"); };
  if (!isRecord(raw) || !Array.isArray(raw.sessions) || (raw.version !== undefined && raw.version !== 1)) fail();
  const d = raw as Record<string, unknown>;
  const fields = (o: Record<string, unknown>, names: string[], check: (v: unknown) => boolean) => {
    for (const k of names) if (o[k] !== undefined && !check(o[k])) fail();
  };
  const str = (v: unknown) => typeof v === "string";
  const strings = (v: unknown) => Array.isArray(v) && v.every(str);
  const num = (v: unknown) => validNumber(v, 0);
  const integer = (v: unknown) => validNumber(v, 1) && Number.isInteger(v);
  const date = (v: unknown) => str(v) && /^\d{4}-\d{2}-\d{2}$/.test(v as string) && !Number.isNaN(Date.parse(v as string)) && new Date(v as string).toISOString().slice(0, 10) === v;
  fields(d, ["programText", "context"], str);
  fields(d, ["question", "activeId"], v => v === null || str(v));
  fields(d, ["lastExportAt", "programUpdatedAt"], num);
  fields(d, ["programFromNotion"], v => typeof v === "boolean");
  fields(d, ["programHistory"], v => Array.isArray(v) && v.every(isProgramVersion));
  fields(d, ["aliases", "drafts"], v => isRecord(v) && Object.values(v).every(str));
  if (d.settings !== undefined) {
    if (!isRecord(d.settings)) fail();
    const st = d.settings as Record<string, unknown>;
    fields(st, ["defaultRest", "skillRest"], num);
    fields(st, ["targetMinutes"], v => validNumber(v, 1));
    fields(st, ["lang"], v => ["auto", "fr", "en"].includes(v as string));
  }
  const ids = new Set<string>();
  for (const value of d.sessions as unknown[]) {
    if (!isRecord(value)) fail();
    const s = value as Record<string, unknown>;
    fields(s, ["id", "title", "note", "planId"], str);
    if (typeof s.id === "string") { if (ids.has(s.id)) fail(); ids.add(s.id); }
    fields(s, ["date"], date);
    fields(s, ["lines"], strings);
    fields(s, ["status"], v => ["live", "done"].includes(v as string));
    fields(s, ["source"], v => ["live", "import", "manual"].includes(v as string));
    fields(s, ["effort"], v => ["easy", "normal", "hard"].includes(v as string));
    fields(s, ["startedAt", "finishedAt"], num);
    if (s.blocks !== undefined) {
      if (!Array.isArray(s.blocks)) fail();
      const blockIds = new Set<string>();
      for (const value of s.blocks as unknown[]) {
        if (!isRecord(value)) fail();
        const b = value as Record<string, unknown>;
        fields(b, ["id", "label"], str);
        if (typeof b.id === "string") { if (blockIds.has(b.id)) fail(); blockIds.add(b.id); }
        fields(b, ["values"], strings);
        fields(b, ["skipped"], v => typeof v === "boolean");
        fields(b, ["sets"], integer);
        fields(b, ["rest"], num);
        fields(b, ["tag"], v => ["noyau", "core", "bonus"].includes(v as string));
        fields(b, ["kind"], v => ["skill", "single", "superset", "timed"].includes(v as string));
        if (b.exos !== undefined) {
          if (!Array.isArray(b.exos)) fail();
          for (const value of b.exos as unknown[]) {
            if (!isRecord(value)) fail();
            const e = value as Record<string, unknown>;
            if (!str(e.name) || !str(e.target)) fail();
            fields(e, ["cue"], str);
            fields(e, ["seconds"], v => validNumber(v, 0.001));
            fields(e, ["perSide"], v => typeof v === "boolean");
          }
        }
        if (b.kind === "timed" && (!Array.isArray(b.exos) || !b.exos.length || !b.exos.every(e => isRecord(e) && validNumber(e.seconds, 0.001)))) fail();
      }
    }
    if (s.activities !== undefined) {
      if (!Array.isArray(s.activities)) fail();
      for (const value of s.activities as unknown[]) {
        if (!isRecord(value)) fail();
        const a = value as Record<string, unknown>;
        if (!str(a.type) || !str(a.label)) fail();
        fields(a, ["id"], str);
        fields(a, ["durationMin", "distanceKm"], num);
      }
    }
  }
  if (d.plan !== undefined) {
    if (!Array.isArray(d.plan)) fail();
    const planIds = new Set<string>();
    for (const value of d.plan as unknown[]) {
      if (!isRecord(value)) fail();
      const p = value as Record<string, unknown>;
      if (!date(p.date) || !str(p.templateId)) fail();
      fields(p, ["id", "title"], str);
      if (typeof p.id === "string") { if (planIds.has(p.id)) fail(); planIds.add(p.id); }
    }
  }
  return migrate(d);
}

const RECOVERY_KEY = "lightgym:recovery";
export function saveRecovery(): boolean {
  try { localStorage.setItem(RECOVERY_KEY, JSON.stringify({ at: Date.now(), data })); return true; }
  catch { return false; }
}
export function getRecovery(): { at: number; data: Data } | null {
  try {
    const value = JSON.parse(localStorage.getItem(RECOVERY_KEY) ?? "null");
    return value && validNumber(value.at, 0) ? { at: value.at, data: readBackup(value.data) } : null;
  } catch { return null; }
}

/** Drafts use the same persistent store and failure banner as logged results. */
function draftValue<T>(raw: string | undefined, initial: T, key: string): T {
  try {
    if (raw === undefined) return initial;
    const value: unknown = JSON.parse(raw);
    if (key.endsWith(":inputs")) return (isRecord(value) && Object.values(value).every(v => typeof v === "string") ? value : initial) as T;
    if (initial === null) return (value === null || typeof value === "string" ? value : initial) as T;
    return typeof value === typeof initial ? value as T : initial;
  } catch { return initial; }
}
export function useDraft<T>(key: string, initial: T): [T, (next: SetStateAction<T>) => void] {
  const d = useData();
  const value = draftValue(d.drafts[key], initial, key);
  const set = (next: SetStateAction<T>) => update(draft => {
    const previous = draftValue(draft.drafts[key], initial, key);
    draft.drafts[key] = JSON.stringify(typeof next === "function" ? (next as (v: T) => T)(previous) : next);
  });
  return [value, set];
}
export function clearDraft(key: string): void { update(d => { delete d.drafts[key]; }); }
