import { connectDatabase, writeNotionSession } from "./notionApi";
import { useSyncExternalStore } from "react";
import { fmtClock, type Lang } from "./dates";
import { DICTS, resolveLang } from "./i18n";
import { isEmpty, sessionMarkdown } from "./sessions";
import { getData, getSaveFailed, subscribeData, type Session } from "./store";

const storageKey = "lightgym:notion:v1";
const disconnectMarker = "disconnect";
const errors = ["token", "database", "schema", "access", "busy", "temporary", "invalid", "duplicate", "storage", "browser"] as const;
type Failure = typeof errors[number];
type Row = { id: string; title: string; hash: string; archive: boolean };
interface Connection {
  source: string;
  token?: string; // Older, server-paired devices reconnect once.
  name: string;
  lang: Lang;
  ignored: string[];
  rows: Row[];
  lastSync?: number;
}
type Summary = { id: string; title: string };
interface Status {
  connection: Connection | null;
  pending: number;
  history: number;
  review: Summary[];
  error?: Failure;
  sending: boolean;
  offline: boolean;
}

let status: Status = { connection: null, pending: 0, history: 0, review: [], sending: false, offline: false };
const listeners = new Set<() => void>();
function publish(change: Partial<Status>) {
  status = { ...status, ...change };
  listeners.forEach(fn => fn());
}
export const useNotion = () => useSyncExternalStore(
  fn => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  () => status, () => status,
);

function load(): Connection | null {
  try {
    const raw = localStorage.getItem(storageKey);
    return raw && raw !== disconnectMarker ? JSON.parse(raw) : null;
  } catch { throw new Error("storage"); }
}
function save(c: Connection | null) {
  try {
    if (c) localStorage.setItem(storageKey, JSON.stringify(c));
    else localStorage.removeItem(storageKey);
  } catch { throw new Error("storage"); }
}

const eligible = (session: Session) => session.status === "done" && !isEmpty(session);

function projection(s: Session, lang: Lang) {
  const t = DICTS[lang].enhancements;
  let markdown = sessionMarkdown(s, lang);
  if (s.effort) markdown += "\n" + t.efforts[s.effort] + "\n";
  if (s.startedAt && s.finishedAt) markdown += "\n" + t.duration + " · " + fmtClock(Math.max(0, s.finishedAt - s.startedAt) / 1000) + "\n";
  return { id: s.id, title: [s.date, s.title].filter(Boolean).join(" — "), markdown };
}

async function fingerprint(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

// Derive outstanding writes from the saved sessions and the last acknowledged
// versions. Closing the PWA between a local save and a network call loses no work.
export async function planNotion(c: Connection, sessions: Session[]) {
  const rows = new Map(c.rows.map(row => [row.id, row]));
  const ignored = new Set(c.ignored);
  const archives = new Map(rows);
  const writes = [];
  let history = 0;
  for (const session of sessions) {
    if (session.status === "live") { archives.delete(session.id); continue; }
    if (!eligible(session)) continue;
    archives.delete(session.id);
    if (ignored.has(session.id)) { history++; continue; }
    const payload = projection(session, c.lang);
    const hash = await fingerprint(JSON.stringify(payload));
    if (hash !== rows.get(session.id)?.hash) writes.push({ payload, hash });
  }
  return { writes, archives: [...archives.values()], history };
}

let timer: ReturnType<typeof setTimeout>;
let retryDelay = 3000;
let retryAt = 0;
let paused = false;
function schedule(delay = 200) {
  clearTimeout(timer);
  timer = setTimeout(() => { void locked(syncOne); }, delay);
}

function failure(error: unknown): Failure {
  const key = error instanceof Error ? error.message : "";
  return errors.find(item => item === key) ?? "temporary";
}

async function locked(fn: () => Promise<void>) {
  try {
    if (!navigator.locks || !crypto.subtle) throw new Error("browser");
    await navigator.locks.request(storageKey, fn);
  } catch (error) {
    const code = failure(error);
    publish({ error: code, sending: false });
    if (["temporary", "busy"].includes(code) && status.connection) {
      retryAt = Date.now() + retryDelay;
      schedule(retryDelay);
      retryDelay = Math.min(120000, retryDelay * 2);
    } else paused = true;
  }
}

async function syncOne() {
  const connection = load();
  const offline = !navigator.onLine;
  if (!connection) {
    publish({ connection, offline, review: [], pending: 0, history: 0, sending: false, error: undefined });
    if (localStorage.getItem(storageKey) === disconnectMarker) save(null);
    return;
  }
  if (getSaveFailed()) throw new Error("storage");
  const sessions = getData().sessions;
  const { writes, archives, history } = await planNotion(connection, sessions);
  if (sessions !== getData().sessions) { schedule(); return; }
  const missing = new Set(archives.map(row => row.id));
  const restored = connection.rows.filter(row => row.archive && !missing.has(row.id));
  if (restored.length) {
    for (const row of restored) row.archive = false;
    save(connection);
  }
  const review = archives.filter(row => !row.archive);
  const approved = archives.filter(row => row.archive);
  publish({ connection, offline, history, review, pending: writes.length + approved.length });
  if (!connection.token) throw new Error("token");
  if (offline || paused || (!writes.length && !approved.length)) return;
  if (retryAt > Date.now()) { schedule(retryAt - Date.now()); return; }

  publish({ sending: true });
  const write = writes[0];
  if (write) {
    const { payload, hash } = write;
    let row = connection.rows.find(item => item.id === payload.id);
    if (!row) {
      // Remember even an uncertain create so its later deletion can be reconciled.
      row = { id: payload.id, title: payload.title, hash: "", archive: false };
      connection.rows.push(row);
    }
    row.hash = "";
    save(connection);
    await writeNotionSession(connection.token, connection.source, payload.id, payload);
    Object.assign(row, { hash, title: payload.title, archive: false });
  } else {
    const row = approved[0];
    row.hash = "";
    save(connection);
    await writeNotionSession(connection.token, connection.source, row.id);
    connection.rows = connection.rows.filter(item => item.id !== row.id);
  }
  connection.lastSync = Date.now();
  save(connection);
  publish({ connection, sending: false, error: undefined });
  retryDelay = 3000;
  retryAt = 0;
  schedule(1100);
}

export function retryNotion() {
  paused = false;
  retryAt = 0;
  retryDelay = 3000;
  publish({ error: undefined });
  schedule(0);
}

export async function connectNotion(database: string, secret: string) {
  await locked(async () => {
    const before = load();
    const token = secret.trim();
    if (!token) throw new Error("token");
    const result = await connectDatabase(database, token);
    const data = getData();
    const connection: Connection = before && before.source === result.source ? before : {
      source: result.source, name: result.name, lang: resolveLang(data.settings.lang),
      ignored: data.sessions.filter(eligible).map(s => s.id), rows: [],
    };
    connection.token = token;
    connection.name = result.name;
    save(connection);
    publish({ connection });
    retryNotion();
  });
}

export async function includeHistory() {
  await locked(async () => {
    const c = load();
    if (c) { c.ignored = []; save(c); retryNotion(); }
  });
}

export async function approveArchives(ids: string[]) {
  try { if (!load()) return; }
  catch { publish({ error: "storage" }); return; }
  await locked(async () => {
    const c = load();
    if (!c || getSaveFailed()) return;
    const present = new Set(getData().sessions.filter(s => s.status === "live" || eligible(s)).map(s => s.id));
    for (const row of c.rows) if (ids.includes(row.id) && !present.has(row.id)) row.archive = true;
    save(c);
    retryNotion();
  });
}

export async function disconnectNotion() {
  await locked(async () => {
    save(null);
    clearTimeout(timer);
    paused = false;
    publish({ connection: null, error: undefined, pending: 0, history: 0, review: [], sending: false });

  });
}

export function startNotion() {
  const wake = () => {
    try { if (localStorage.getItem(storageKey)) schedule(); }
    catch { publish({ error: "storage" }); }
  };
  subscribeData(wake);
  window.addEventListener("online", wake);
  window.addEventListener("offline", wake);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
  window.addEventListener("storage", event => {
    if (event.key === storageKey || event.key === null) {
      paused = false;
      schedule();
    }
  });
  wake();
}
