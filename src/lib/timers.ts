// Minuteurs qui continuent de tourner quand on change d'onglet : repos entre séries et chrono d'intervalles.
// Le temps est calculé depuis Date.now(), donc juste même si le navigateur ralentit les intervalles.

import { useSyncExternalStore } from "react";
import { beep, vibrate } from "./device";
import { getData, update } from "./store";

let version = 0;
const listeners = new Set<() => void>();
const emit = () => {
  persistTimers();
  version++;
  listeners.forEach((l) => l());
};
export const useTimers = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
  );

/* ---------- Repos ---------- */
export interface RestState {
  end: number;
  total: number;
  overAt: number | null;
  warned: number;
}
export let rest: RestState | null = null;

export function startRest(seconds: number): void {
  rest = { end: Date.now() + seconds * 1000, total: seconds, overAt: null, warned: 0 };
  emit();
}
export function addRest(seconds: number): void {
  if (!rest) return;
  rest.end = Math.max(Date.now(), rest.end) + seconds * 1000;
  rest.total += seconds;
  rest.overAt = null;
  emit();
}
export function stopRest(): void {
  rest = null;
  emit();
}

/* ---------- Chrono ---------- */
export interface Preset {
  id: string;
  work: number;
  rest: number;
  rounds: number;
  stopwatch?: boolean;
  custom?: boolean;
}

export const PRESETS: Preset[] = [
  { id: "corde", work: 60, rest: 20, rounds: 10 },
  { id: "tabata", work: 20, rest: 10, rounds: 8 },
  { id: "hiit", work: 40, rest: 20, rounds: 10 },
  { id: "emom", work: 60, rest: 0, rounds: 10 },
  { id: "watch", work: 0, rest: 0, rounds: 0, stopwatch: true },
  { id: "custom", work: 45, rest: 15, rounds: 6, custom: true },
];

export const PREP_SECONDS = 5;

export type Phase = "idle" | "prep" | "work" | "rest" | "done" | "running" | "paused";

export const chrono = {
  preset: PRESETS[0],
  phase: "idle" as Phase,
  round: 0,
  end: 0,
  pausedLeft: null as number | null,
  swStart: 0,
  swAcc: 0,
  startedAt: 0,
};

export const presetTotal = (p: Preset) => p.rounds * p.work + Math.max(0, p.rounds - 1) * p.rest;

export function selectPreset(p: Preset): void {
  resetChrono();
  chrono.preset = p;
  emit();
}

export function resetChrono(): void {
  Object.assign(chrono, { phase: "idle", round: 0, end: 0, pausedLeft: null, swStart: 0, swAcc: 0, startedAt: 0 });
  emit();
}

export function stopwatchMs(): number {
  return chrono.swAcc + (chrono.phase === "running" ? Date.now() - chrono.swStart : 0);
}

export function toggleChrono(): void {
  const p = chrono.preset;
  if (p.stopwatch) {
    if (chrono.phase === "running") {
      chrono.swAcc += Date.now() - chrono.swStart;
      chrono.phase = "paused";
    } else {
      chrono.swStart = Date.now();
      chrono.phase = "running";
    }
  } else if (chrono.phase === "idle" || chrono.phase === "done") {
    Object.assign(chrono, { round: 1, phase: "prep", end: Date.now() + PREP_SECONDS * 1000, pausedLeft: null, startedAt: Date.now() });
    beep(660, 0.1);
  } else if (chrono.pausedLeft !== null) {
    chrono.end = Date.now() + chrono.pausedLeft;
    chrono.pausedLeft = null;
  } else {
    chrono.pausedLeft = chrono.end - Date.now();
  }
  emit();
}

export const chronoActive = () =>
  chrono.preset.stopwatch ? chrono.phase === "running" : ["prep", "work", "rest"].includes(chrono.phase) && chrono.pausedLeft === null;

export function phaseLeft(): number {
  return (chrono.pausedLeft ?? chrono.end - Date.now()) / 1000;
}

/** Tours terminés (pour l'enregistrement d'une séance interrompue). */
export function completedRounds(): number {
  if (chrono.phase === "done") return chrono.preset.rounds;
  if (chrono.phase === "rest") return chrono.round;
  return Math.max(0, chrono.round - 1);
}

/* ---------- Minuteur guidé (blocs minutés : yoga, routine de mobilité) ---------- */

export interface GuidedStep {
  name: string;
  cue?: string;
  seconds: number;
  /** Étape par côté : premier ou second côté. */
  side?: "first" | "second";
}

export const guided = {
  /** Bloc en cours ("sessionId:blockId"), null si aucun. */
  key: null as string | null,
  steps: [] as GuidedStep[],
  /** -1 pendant la préparation. */
  index: -1,
  end: 0,
  pausedLeft: null as number | null,
  /** Début de la première étape et temps passé en pause, pour mesurer le temps réel. */
  startedAt: 0,
  pausedAt: 0,
  pausedTotal: 0,
  onDone: null as ((seconds: number) => void) | null,
};

export function startGuided(key: string, steps: GuidedStep[], onDone: (seconds: number) => void): void {
  Object.assign(guided, {
    key, steps, index: -1, end: Date.now() + PREP_SECONDS * 1000,
    pausedLeft: null, startedAt: 0, pausedAt: 0, pausedTotal: 0, onDone,
  });
  beep(660, 0.1);
  emit();
}

export function toggleGuided(): void {
  if (!guided.key) return;
  if (guided.pausedLeft !== null) {
    guided.end = Date.now() + guided.pausedLeft;
    guided.pausedLeft = null;
    if (guided.pausedAt) guided.pausedTotal += Date.now() - guided.pausedAt;
    guided.pausedAt = 0;
  } else {
    guided.pausedLeft = guided.end - Date.now();
    guided.pausedAt = Date.now();
  }
  emit();
}

function enterStep(i: number, at: number): void {
  guided.index = i;
  if (i === 0 && !guided.startedAt) guided.startedAt = at;
  guided.end = at + guided.steps[i].seconds * 1000;
  // Bip double au changement de côté, bip simple au changement d'exercice.
  if (guided.steps[i].side === "second") { beep(740, 0.12); setTimeout(() => beep(740, 0.12), 180); }
  else beep(880, 0.3);
  vibrate(120);
}

/** Saute à l'étape suivante (ou précédente) sans attendre la fin du temps. */
export function jumpGuided(delta: 1 | -1): void {
  if (!guided.key) return;
  const next = Math.max(0, guided.index + delta);
  if (next >= guided.steps.length) { finishGuided(); return; }
  const paused = guided.pausedLeft !== null;
  enterStep(next, Date.now());
  if (paused) guided.pausedLeft = guided.end - Date.now();
  emit();
}

/** Termine le bloc, au bout du temps ou plus tôt : enregistre le temps réellement passé. */
export function finishGuided(at = Date.now()): void {
  if (!guided.key) return;
  const now = at;
  const paused = guided.pausedAt ? now - guided.pausedAt : 0;
  const spent = guided.startedAt ? Math.round((now - guided.startedAt - guided.pausedTotal - paused) / 1000) : 0;
  const done = guided.onDone;
  const key = guided.key;
  guided.key = null;
  guided.onDone = null;
  emit();
  if (spent > 0) {
    const [sessionId, blockId] = key.split(":");
    update(d => {
      const block = d.sessions.find(s => s.id === sessionId)?.blocks.find(b => b.id === blockId);
      if (block && !block.values.length) block.values.push(`${Math.floor(spent / 60)}:${String(spent % 60).padStart(2, "0")}`);
    });
  }
  done?.(spent);
}

export function cancelGuided(): void {
  guided.key = null;
  guided.onDone = null;
  emit();
}

export const guidedLeft = () => (guided.pausedLeft ?? guided.end - Date.now()) / 1000;

/* ---------- Boucle ---------- */
let lastWarn = "";
export function tick() {
  let changed = false;

  if (rest) {
    const left = (rest.end - Date.now()) / 1000;
    const s = Math.ceil(left);
    if (left > 0 && s <= 3 && rest.warned !== s) {
      rest.warned = s;
      beep(520, 0.08);
    }
    if (left <= 0 && !rest.overAt) {
      rest.overAt = Date.now();
      beep(880, 0.4);
      vibrate([200, 80, 200]);
    }
    if (rest.overAt && Date.now() - rest.overAt > 5000) rest = null;
    changed = true;
  }

  if (setTimer) {
    changed = true;
    if (setTimer.pausedAt === null && setTimer.stoppedAt === null) {
      const elapsed = setTimerElapsed();
      if (elapsed >= 0 && !setTimer.prepared) { setTimer.prepared = true; beep(880, 0.3); }
      const left = setTimer.mode === "countdown" ? setTimer.total - elapsed : -elapsed;
      const n = Math.ceil(left);
      if (left > 0 && n <= 3 && setTimer.warned !== n) { setTimer.warned = n; beep(600, 0.07); }
      if (setTimer.mode === "countdown" && elapsed >= setTimer.total) {
        setTimer.stoppedAt = setTimer.startedAt + setTimer.pausedTotal + setTimer.total * 1000;
        beep(988, 0.7); vibrate([300, 100, 300]);
      }
    }
  }

  const p = chrono.preset;
  if (p.stopwatch) {
    if (chrono.phase === "running") changed = true;
  } else if (["prep", "work", "rest"].includes(chrono.phase) && chrono.pausedLeft === null) {
    changed = true;
    let left = chrono.end - Date.now();
    // Rattrape plusieurs phases si l'app a été mise en veille.
    while (left <= 0 && chrono.phase !== "done") {
      const base = chrono.end;
      if (chrono.phase === "prep") {
        chrono.phase = "work";
        chrono.end = base + p.work * 1000;
        beep(880, 0.3);
      } else if (chrono.phase === "work") {
        if (chrono.round >= p.rounds) {
          chrono.phase = "done";
          beep(988, 0.7);
          vibrate([300, 100, 300]);
          break;
        }
        if (p.rest > 0) {
          chrono.phase = "rest";
          chrono.end = base + p.rest * 1000;
          beep(440, 0.3);
        } else {
          chrono.round++;
          chrono.end = base + p.work * 1000;
          beep(880, 0.3);
        }
      } else if (chrono.phase === "rest") {
        chrono.round++;
        chrono.phase = "work";
        chrono.end = base + p.work * 1000;
        beep(880, 0.3);
      }
      left = chrono.end - Date.now();
    }
    const s = Math.ceil(left / 1000);
    const key = `${chrono.phase}${chrono.round}${s}`;
    if (chrono.phase !== "done" && s > 0 && s <= 3 && key !== lastWarn) {
      lastWarn = key;
      beep(600, 0.07);
    }
  }

  if (guided.key && guided.pausedLeft === null) {
    changed = true;
    while (guided.key && Date.now() >= guided.end) {
      const next = guided.index + 1;
      if (next >= guided.steps.length) {
        beep(988, 0.7);
        vibrate([300, 100, 300]);
        finishGuided(guided.end);
        break;
      }
      enterStep(next, guided.end);
    }
    if (guided.key) {
      const s = Math.ceil((guided.end - Date.now()) / 1000);
      const key = `g${guided.index}:${s}`;
      if (s > 0 && s <= 3 && key !== lastWarn) {
        lastWarn = key;
        beep(600, 0.07);
      }
    }
  }

  if (changed) emit();
}



/* ---------- One timed set; the user confirms its result before logging ---------- */
export interface SetTimer {
  key: string;
  mode: "countdown" | "stopwatch";
  total: number;
  startedAt: number;
  pausedAt: number | null;
  pausedTotal: number;
  stoppedAt: number | null;
  prepared: boolean;
  warned: number;
}
export let setTimer: SetTimer | null = null;
export const setTimerElapsed = () => setTimer ? ((setTimer.stoppedAt ?? setTimer.pausedAt ?? Date.now()) - setTimer.startedAt - setTimer.pausedTotal) / 1000 : 0;
export function startSetTimer(key: string, seconds: number, mode: SetTimer["mode"] = "countdown"): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  stopRest();
  setTimer = { key, mode, total: seconds, startedAt: Date.now() + 3000, pausedAt: null, pausedTotal: 0, stoppedAt: null, prepared: false, warned: 0 };
  beep(660, 0.1); emit();
}
export function toggleSetTimer(): void {
  if (!setTimer || setTimer.stoppedAt !== null) return;
  if (setTimer.pausedAt !== null) { setTimer.pausedTotal += Date.now() - setTimer.pausedAt; setTimer.pausedAt = null; }
  else setTimer.pausedAt = Date.now();
  emit();
}
export function finishSetTimer(): void {
  if (!setTimer) return;
  setTimer.stoppedAt ??= setTimer.pausedAt ?? Date.now();
  emit();
}
export function cancelSetTimer(): void { setTimer = null; emit(); }
export function cancelSessionTimers(sessionId: string): void {
  if (guided.key?.startsWith(`${sessionId}:`)) cancelGuided();
  if (setTimer?.key.startsWith(`${sessionId}:`)) cancelSetTimer();
}

/* Store only serializable state, once per state change (not once per clock frame). */
const TIMER_KEY = "lightgym:timers:v1";
let lastSnapshot = "";
function persistTimers() {
  try {
    const snapshot = JSON.stringify({ rest, chrono, guided: { ...guided, onDone: null }, setTimer });
    if (snapshot !== lastSnapshot && typeof localStorage !== "undefined") { localStorage.setItem(TIMER_KEY, snapshot); lastSnapshot = snapshot; }
  } catch { /* Timer still works if browser storage is unavailable. */ }
}
const finite = (n: unknown) => typeof n === "number" && Number.isFinite(n);
const nullableNumber = (n: unknown) => n === null || finite(n);
export function restoreTimers(): void {
  try {
    const raw = JSON.parse(localStorage.getItem(TIMER_KEY) ?? "null");
    if (!raw || typeof raw !== "object") return;
    const r = raw.rest;
    if (r && [r.end, r.total, r.warned].every(finite) && r.total > 0 && nullableNumber(r.overAt)) rest = r;
    const c = raw.chrono;
    if (c && c.preset && [c.preset.work, c.preset.rest, c.preset.rounds].every(finite) && c.preset.work >= 0 && c.preset.rest >= 0 && c.preset.rounds >= 0 && (c.preset.stopwatch || (c.preset.work > 0 && c.preset.rounds > 0))
      && [c.round, c.end, c.swStart, c.swAcc, c.startedAt].every(finite) && nullableNumber(c.pausedLeft)
      && ["idle", "prep", "work", "rest", "done", "running", "paused"].includes(c.phase)) Object.assign(chrono, c);
    const keyExists = (key: unknown) => typeof key === "string" && getData().sessions.some(s => s.status === "live" && s.blocks.some(b => key.startsWith(`${s.id}:${b.id}`)));
    const g = raw.guided;
    if (g && keyExists(g.key) && Array.isArray(g.steps) && g.steps.length && g.steps.every((step: GuidedStep) => step && typeof step.name === "string" && finite(step.seconds) && step.seconds > 0)
      && [g.index, g.end, g.startedAt, g.pausedAt, g.pausedTotal].every(finite) && nullableNumber(g.pausedLeft) && Number.isInteger(g.index) && g.index >= -1 && g.index < g.steps.length)
      Object.assign(guided, g, { onDone: null });
    const st = raw.setTimer;
    if (st && keyExists(st.key) && ["countdown", "stopwatch"].includes(st.mode) && [st.total, st.startedAt, st.pausedTotal, st.warned].every(finite) && st.total > 0 && st.pausedTotal >= 0 && nullableNumber(st.pausedAt) && nullableNumber(st.stoppedAt)) setTimer = st;
  } catch { /* Ignore incomplete or unreadable timer state. */ }
}
export function resetAllTimers(): void {
  rest = null;
  setTimer = null;
  guided.key = null;
  guided.onDone = null;
  resetChrono();
}
if (typeof window !== "undefined") {
  restoreTimers();
  // Wait for React to mount before catching up a completed guided block.
  setInterval(tick, 200);
}
