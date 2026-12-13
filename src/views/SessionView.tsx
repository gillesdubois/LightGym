import { approveArchives } from "../lib/notion";
import { useEffect, useRef, useState } from "react";
import type { Nav, Preview } from "../App";
import { ActivityLine, Chip, Confirm, LineView, useNow, useTemplates } from "../components/common";
import AdaptBlock from "../components/AdaptBlock";
import SetTimer from "../components/SetTimer";
import GuidedBlock from "../components/GuidedBlock";
import PlanCard from "../components/PlanCard";
import { DAYS, dayLabel, fmtClock, todayISO } from "../lib/dates";
import { releaseScreen, toast, unlockAudio } from "../lib/device";
import { type Dict, useT } from "../lib/i18n";
import { parseLine, parseTarget, parseValue } from "../lib/parse";
import { type BlockDef, placeholderFor, timedSteps, timedTotal } from "../lib/program";
import { isEmpty, lastPerformance, moveSession, pendingPlanOn } from "../lib/sessions";
import { type Block, type Data, getData, getSaveFailed, type Session, update, useDraft } from "../lib/store";
import { cancelSessionTimers, cancelSetTimer, guided, setTimer, startRest, stopRest, useTimers } from "../lib/timers";

export default function SessionView({ data, nav, session, preview, onBack }: {
  data: Data;
  nav: Nav;
  session: Session | null;
  preview: Preview | null;
  onBack: () => void;
}) {
  if (preview) return <PreviewView data={data} nav={nav} preview={preview} onBack={onBack} />;
  if (!session) return <Picker data={data} nav={nav} />;
  return <Editor key={session.id} data={data} nav={nav} s={session} />;
}

/* ---------- Aperçu d'un bloc, sans rien démarrer ---------- */

function blockMeta(t: Dict, b: BlockDef) {
  if (b.kind === "timed") return `${t.session.guided.steps(timedSteps(b))} · ${t.session.guided.total(fmtClock(timedTotal(b)))}`;
  return [b.sets > 1 ? t.session.sets(b.sets) : null, b.rest ? t.session.rest(fmtClock(b.rest)) : null].filter(Boolean).join(" · ");
}

function PreviewView({ data, nav, preview, onBack }: { data: Data; nav: Nav; preview: Preview; onBack: () => void }) {
  const t = useT();
  const { templates } = useTemplates(data);
  const tpl = templates.find((x) => x.id === preview.templateId);
  return (
    <div className="stack">
      <button type="button" className="btn sm ghost start" onClick={onBack}>‹ {t.session.back}</button>
      <section className="card">
        <h2 className="h2">{tpl?.title ?? "—"}</h2>
        <span className="small">{t.session.planned(dayLabel(preview.date, t.lang))}</span>
        {!tpl && <span className="small">{t.plan.missing}</span>}
      </section>
      {tpl?.blocks.map((b, i) => (
        <section key={i} className="card">
          <div className="row between">
            <span className="blk-label">{b.label}</span>
            <span className="row">
              {b.tag === "bonus" && <span className="pill bonus">{t.session.bonus}</span>}
              {b.tag === "core" && <span className="pill">{t.session.core}</span>}
            </span>
          </div>
          {b.exos.map((e, j) => (
            <div key={j} className="pair">
              <span>{e.name}</span>
              {e.target && <span className="target">{e.seconds ? `${fmtClock(e.seconds)}${e.perSide ? " ×2" : ""}` : e.target}</span>}
              {e.cue && <span className="small cue">{e.cue}</span>}
            </div>
          ))}
          {blockMeta(t, b) && <span className="small mono">{blockMeta(t, b)}</span>}
        </section>
      ))}
      {tpl && (
        <button type="button" className="btn primary" onClick={() => nav.startSession(preview.date, tpl, preview.planId)}>{t.session.startSession}</button>
      )}
    </div>
  );
}

/* ---------- Aucune séance ouverte : choisir quoi faire ---------- */

function Picker({ data, nav }: { data: Data; nav: Nav }) {
  const t = useT();
  const [date, setDate] = useState(todayISO());
  const { templates } = useTemplates(data);
  const byId = new Map(templates.map((x) => [x.id, x]));
  const pending = pendingPlanOn(data, date);
  return (
    <div className="stack">
      <section className="card">
        <h2 className="h2">{t.session.newTitle}</h2>
        <label className="lbl" htmlFor="pick-date">{t.session.date}
          <input className="field" id="pick-date" type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </label>
        <button type="button" className="btn primary" onClick={() => nav.startSession(date, null)}>{t.session.freeSession}</button>
      </section>
      {pending.length > 0 && (
        <section className="card">
          <span className="blk-label">{t.today.planned}</span>
          {pending.map((p) => <PlanCard key={p.id} item={p} template={byId.get(p.templateId)} nav={nav} />)}
        </section>
      )}
      {templates.length > 0 && (
        <section className="card">
          <span className="blk-label">{t.session.fromProgram}</span>
          <div className="tpl-list">
            {templates.map((x) => (
              <button key={x.id} type="button" className="tpl" onClick={() => nav.preview({ templateId: x.id, date })}>
                <span>
                  <b>{x.title}</b>
                  <span className="small">{x.blocks.map((b) => b.exos.map((e) => e.name).join(" / ")).join(" · ")}</span>
                </span>
                {x.weekday !== null && <span className="mono small">{DAYS[t.lang].short[x.weekday]}</span>}
              </button>
            ))}
          </div>
        </section>
      )}
      {!templates.length && <p className="small">{t.session.noProgram}</p>}
    </div>
  );
}

/* ---------- Séance ouverte : un bloc à la fois ---------- */

const isDone = (b: Block) => b.skipped || b.values.length >= b.sets;

/** Premier bloc à faire après `fromIndex`, en revenant au début si besoin. */
function nextOpen(blocks: Block[], fromIndex = -1): string | null {
  for (let k = 1; k <= blocks.length; k++) {
    const b = blocks[(fromIndex + k + blocks.length) % blocks.length];
    if (!isDone(b)) return b.id;
  }
  return null;
}

function targetsOf(b: Block) {
  return {
    single: b.exos.length === 1 ? parseTarget(b.exos[0]?.target) : null,
    pair: b.exos.length === 2 ? b.exos.map((e) => parseTarget(e.target)) : null,
  };
}

function Editor({ data, nav, s }: { data: Data; nav: Nav; s: Session }) {
  useTimers();
  const t = useT();
  const live = s.status === "live";
  const [inputs, setInputs] = useDraft<Record<string, string>>(`session:${s.id}:inputs`, {});
  const now = useNow(live);
  const [free, setFree] = useDraft(`session:${s.id}:free`, "");
  const [editLines, setEditLines] = useDraft<string | null>(`session:${s.id}:edit`, null);
  const [focusId, setFocusId] = useState<string | null>(() => {
    const key = setTimer?.key ?? guided.key;
    return key?.startsWith(`${s.id}:`) ? s.blocks.find(b => key.startsWith(`${s.id}:${b.id}`))?.id ?? nextOpen(s.blocks) : nextOpen(s.blocks);
  });
  const editorRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const editor = editorRef.current!;
    const view = editor.closest("main")!;
    const viewport = window.visualViewport;
    // The soft keyboard can shrink the visible area without resizing the layout.
    const reveal = () => {
      const field = document.activeElement;
      if (!(field instanceof HTMLElement) || !editor.contains(field) || !field.matches("input, textarea")) return;
      const bounds = view.getBoundingClientRect();
      const top = Math.max(bounds.top, viewport?.offsetTop ?? 0);
      const bottom = Math.min(bounds.bottom, viewport ? viewport.offsetTop + viewport.height : bounds.bottom);
      const entry = field.closest(".entry")?.getBoundingClientRect();
      const rect = entry && entry.height <= bottom - top - 8 ? entry : field.getBoundingClientRect();
      if (rect.bottom > bottom - 4) view.scrollTop += rect.bottom - bottom + 4;
      else if (rect.top < top + 4) view.scrollTop += rect.top - top - 4;
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(view);
    editor.addEventListener("focusin", reveal);
    viewport?.addEventListener("resize", reveal);
    return () => {
      observer.disconnect();
      editor.removeEventListener("focusin", reveal);
      viewport?.removeEventListener("resize", reveal);
    };
  }, []);
  const blockRefs = useRef(new Map<string, HTMLElement>());
  const pendingScroll = useRef(false);

  // Après un changement de bloc, on amène le nouveau bloc en haut de l'écran.
  useEffect(() => {
    if (!pendingScroll.current || !focusId) return;
    pendingScroll.current = false;
    const el = blockRefs.current.get(focusId);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    el?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }, [focusId]);

  const focus = (id: string | null, scroll = true) => {
    pendingScroll.current = scroll;
    setFocusId(id);
  };

  const patch = (fn: (x: Session) => void) =>
    update((d) => {
      const x = d.sessions.find((y) => y.id === s.id);
      if (x) fn(x);
    });

  const elapsed = s.startedAt ? ((s.finishedAt ?? now) - s.startedAt) / 1000 : 0;
  const target = data.settings.targetMinutes * 60;
  const total = s.blocks.length;

  const addSet = (blockId: string) => {
    if (setTimer?.key.startsWith(`${s.id}:${blockId}:`)) return;
    unlockAudio();
    const idx = s.blocks.findIndex((x) => x.id === blockId);
    const b = s.blocks[idx];
    const val = (inputs[blockId] ?? "").trim() || placeholderFor(b);
    if (!val) {
      toast(t.session.needValue);
      return;
    }
    patch((x) => x.blocks.find((y) => y.id === blockId)!.values.push(val));
    setInputs((m) => ({ ...m, [blockId]: "" }));
    const count = b.values.length + 1;
    const feedback = t.session.logged(count, val);
    if (count >= b.sets) {
      // Bloc terminé : on passe au suivant. Le repos tourne quand même s'il en reste un après.
      const after = s.blocks.map((x, i) => (i === idx ? { ...x, values: [...x.values, val] } : x));
      const next = nextOpen(after, idx);
      if (next && b.rest > 0) startRest(b.rest);
      focus(next);
      if (!next) {
        toast(getSaveFailed() ? t.session.allDone : `${feedback} · ${t.session.allDone}`);
        return;
      }
    } else if (b.rest > 0) {
      startRest(b.rest);
    }
    if (!getSaveFailed()) toast(feedback);
  };

  const toggleSkip = (blockId: string) => {
    const idx = s.blocks.findIndex((x) => x.id === blockId);
    const b = s.blocks[idx];
    if (setTimer?.key.startsWith(`${s.id}:${blockId}:`)) cancelSetTimer();
    patch((x) => { const y = x.blocks.find((z) => z.id === blockId)!; y.skipped = !y.skipped; });
    if (!b.skipped && focusId === blockId) {
      const after = s.blocks.map((x, i) => (i === idx ? { ...x, skipped: true } : x));
      focus(nextOpen(after, idx));
    }
  };

  const stopGuidedHere = () => cancelSessionTimers(s.id);

  /** Fin d'un bloc minuté : on note le temps réel et on passe au bloc suivant. */
  const completeTimed = (blockId: string) => (seconds: number) => {
    if (seconds <= 0) return;
    const value = fmtClock(seconds);
    update((d) => {
      const b = d.sessions.find((y) => y.id === s.id)?.blocks.find((y) => y.id === blockId);
      if (b && !b.values.length) b.values.push(value);
    });
    toast(t.session.guided.recorded(value));
    const fresh = getData().sessions.find((y) => y.id === s.id);
    if (fresh) focus(nextOpen(fresh.blocks, fresh.blocks.findIndex((y) => y.id === blockId)));
  };

  const finish = () => {
    stopGuidedHere();
    update((d) => {
      const x = d.sessions.find((y) => y.id === s.id);
      if (x) { x.status = "done"; x.finishedAt = Date.now(); }
      if (x && isEmpty(x)) d.sessions = d.sessions.filter((y) => y.id !== s.id);
      d.activeId = null;
    });
    stopRest();
    releaseScreen();
    toast(isEmpty(s) ? t.session.emptyFinish : t.session.finished);
    nav.go("today");
  };

  const close = () => {
    update((d) => { d.activeId = null; });
    nav.go("today");
  };

  const freePreview = free.split("\n").map((l) => l.trim()).filter(Boolean);
  const warnings = [
    freePreview.length > 0 && t.session.pendingLines,
    editLines !== null && editLines !== s.lines.join("\n") && t.session.pendingEdits,
    ...s.blocks.filter(b => inputs[b.id]?.trim()).map(b => t.session.pendingResult(b.label)),
  ].filter(Boolean);
  const pending = warnings.length > 0 && (
    <div className="warn">{warnings.map((message, i) => <p key={i}>{message}</p>)}</div>
  );
  const allDone = total > 0 && s.blocks.every(isDone);
  const timerBlock = setTimer?.key.startsWith(`${s.id}:`) ? s.blocks.find(b => setTimer!.key.startsWith(`${s.id}:${b.id}:`)) : null;

  return (
    <div ref={editorRef} className="stack session-editor">
      {timerBlock && timerBlock.id !== focusId && <button type="button" className="btn" onClick={() => focus(timerBlock.id)}>{t.enhancements.timerReturn}</button>}
      <section className="card">
        {live && s.startedAt && s.date === todayISO() ? (
          <>
            <div className="row between">
              <span className="mono">{t.session.elapsed(fmtClock(elapsed))}</span>
              <span className="small">{t.session.target(data.settings.targetMinutes)}</span>
            </div>
            <div className="progress"><i style={{ width: `${Math.min(100, (elapsed / target) * 100)}%`, background: elapsed > target ? "var(--work)" : undefined }} /></div>
          </>
        ) : (
          <span className="small">{live ? t.session.inProgress : t.session.saved(dayLabel(s.date, t.lang))}</span>
        )}
        <details>
          <summary>{t.session.details}</summary>
          <div className="grid2">
            <label className="lbl" htmlFor="s-title">{t.session.title}
              <input className="field" id="s-title" value={s.title} placeholder={t.session.titlePh} onChange={(e) => patch((x) => { x.title = e.target.value; })} />
            </label>
            <label className="lbl" htmlFor="s-date">{t.session.date}
              <input className="field" id="s-date" type="date" value={s.date} onChange={(e) => e.target.value && update((d) => moveSession(d, s.id, e.target.value))} />
            </label>
          </div>
        </details>
      </section>

      {s.blocks.map((b, i) => {
        const { single, pair } = targetsOf(b);
        const chips = b.values.map((v, j) => {
          if (!v.trim()) return <span key={j} className="chip empty">{t.session.emptySet(j + 1)}</span>;
          const p = parseValue(v, single, pair);
          return p ? <Chip key={j} v={p} /> : null;
        });
        const setRef = (el: HTMLElement | null) => { if (el) blockRefs.current.set(b.id, el); else blockRefs.current.delete(b.id); };

        if (b.id !== focusId) {
          return (
            <button
              key={b.id}
              ref={setRef}
              type="button"
              className={`blk-row ${isDone(b) ? "done" : ""} ${b.skipped ? "skipped" : ""}`}
              onClick={() => focus(b.id, false)}
            >
              <span className="blk-row-head">
                <span className="blk-label">{b.label}</span>
                <span className="setcount">{b.skipped ? t.session.skipped : `${b.values.length}/${b.sets}`}</span>
              </span>
              <span className="blk-row-name">
                {b.kind === "timed"
                  ? `${t.session.guided.steps(timedSteps(b))} · ${fmtClock(timedTotal(b))}`
                  : b.exos.map((e) => e.name).join(" / ")}
              </span>
              {b.values.length > 0 && <span className="chips">{chips}</span>}
            </button>
          );
        }

        if (b.kind === "timed") {
          return (
            <section key={b.id} ref={setRef} className="card blk focused" aria-current="step">
              {b.values.length ? (
                <>
                  <span className="blk-label">{t.session.blockOf(i + 1, total)} · {b.label}</span>
                  <div className="chips">{chips}</div>
                  <button type="button" className="btn sm ghost start" onClick={() => patch((x) => { x.blocks.find((y) => y.id === b.id)!.values = []; })}>{t.session.undo}</button>
                </>
              ) : (
                <GuidedBlock
                  guidedKey={`${s.id}:${b.id}`}
                  block={b}
                  heading={`${t.session.blockOf(i + 1, total)} · ${b.label}`}
                  onComplete={completeTimed(b.id)}
                />
              )}
            </section>
          );
        }

        const ph = placeholderFor(b);

        const nextNumber = b.values.length + 1;
        const nextLabel = t.session.nextSet(nextNumber, b.sets);
        const simple = b.sets === 1 && b.rest === 0;
        const timingHere = setTimer?.key.startsWith(`${s.id}:${b.id}:`) ?? false;
        return (
          <section key={b.id} ref={setRef} className="card blk focused" aria-current="step">
            <div className="row between">
              <span className="blk-label">{t.session.blockOf(i + 1, total)} · {b.label}{b.rest ? ` · ${t.session.rest(fmtClock(b.rest))}` : ""}</span>
              <span className="row">
                {b.tag === "bonus" && <span className="pill bonus">{t.session.bonus}</span>}
                {b.tag === "core" && <span className="pill">{t.session.core}</span>}
                {b.tag === "bonus" && (
                  <button type="button" className="btn sm ghost" onClick={() => toggleSkip(b.id)}>{t.session.skip}</button>
                )}
              </span>
            </div>
            {b.exos.map((e, j) => (
              <div key={j} className="pair big"><span>{e.name}</span>{e.target && <span className="target">{e.target}</span>}</div>
            ))}
            {b.exos.map((exo, j) => {
              const previous = lastPerformance(data, s, exo.name);
              return previous ? <div key={`previous-${j}`} className="small last-performance"><b>{t.enhancements.lastTime} · {exo.name}</b><span>{dayLabel(previous.date, t.lang)} · {[previous.load, previous.targetTxt ? `[${previous.targetTxt}]` : null].filter(Boolean).join(" · ")} · {previous.values.map(v => `${v.side ? v.side + " " : ""}${v.txt}`).join(", ")}</span></div> : null;
            })}
            <div className="row between">
              <div className="chips">{b.values.length ? chips : <span className="small">{t.session.noSet}</span>}</div>
              <span className="setcount">{b.values.length}/{b.sets}</span>
            </div>
            <label className="set-label" htmlFor={`in-${b.id}`}>{nextLabel}</label>
            <div className="entry">
              <input
                className="field mono"
                id={`in-${b.id}`}
                aria-label={`${nextLabel} · ${t.session.resultLabel(b.label)}`}
                disabled={timingHere}
                value={inputs[b.id] ?? ""}
                placeholder={ph || t.session.valuePh}
                autoComplete="off"
                enterKeyHint="done"
                onChange={(e) => setInputs((m) => ({ ...m, [b.id]: e.target.value }))}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) addSet(b.id); }}
              />
              <button type="button" className="btn primary" disabled={timingHere} onClick={() => addSet(b.id)}>{!(inputs[b.id] ?? "").trim() && ph ? t.enhancements.validateValue(ph) : simple ? t.session.validate : t.session.logSet(nextNumber)}</button>
              <button type="button" className="btn ghost" disabled={!b.values.length} onClick={() => patch((x) => { x.blocks.find((y) => y.id === b.id)!.values.pop(); })}>{t.session.undo}</button>
            </div>
            {b.exos.map((exo, j) => {
              const duration = parseTarget(exo.target);
              return duration?.unit === "s" && duration.high > 0 ? <SetTimer key={`${j}:${exo.target}`} timerKey={`${s.id}:${b.id}:${j}`} seconds={duration.high} name={exo.name} onUse={seconds => setInputs(current => {
                if (b.exos.length === 1) return { ...current, [b.id]: `${seconds}s` };
                const values = (current[b.id] ?? "").split("/");
                while (values.length < b.exos.length) values.push("");
                values[j] = `${seconds}s`;
                return { ...current, [b.id]: values.join("/") };
              })} /> : null;
            })}
            <details onToggle={event => {
              const panel = event.currentTarget;
              if (panel.open && b.values.length) panel.scrollIntoView({ block: "nearest" });
            }}>
              <summary>{t.enhancements.editSets}</summary>
              {b.values.length > 0 && <p className="small">{t.session.corrections}</p>}
              {b.values.map((value, j) => (
                <label key={j} className="lbl correction">
                  {t.enhancements.editSet(j + 1)}
                  <input className="field mono" value={value} onChange={event => {
                    const result = event.target.value;
                    patch(x => { x.blocks.find(block => block.id === b.id)!.values[j] = result; });
                  }} />
                  {!value.trim() && <span className="warn">{t.session.emptySet(j + 1)}</span>}
                </label>
              ))}
            </details>
            {live && !timingHere && <AdaptBlock block={b} sessionId={s.id} data={data} onApply={id => focus(id)} />}

          </section>
        );
      })}

      {allDone && live && (
        <section className="card inset">
          <b>{t.session.allDone}</b>
          {pending}
          <button type="button" className="btn primary start" onClick={finish}>{t.session.finish}</button>
        </section>
      )}

      <section className="card">
        <span className="blk-label">{t.session.freeLines}</span>
        {editLines === null ? (
          <>
            {s.lines.map((l, i) => <LineView key={i} line={l} />)}
            {s.lines.length > 0 && (
              <button type="button" className="btn sm ghost start" onClick={() => setEditLines(s.lines.join("\n"))}>{t.session.editText}</button>
            )}
          </>
        ) : (
          <>
            <textarea className="field mono" id="s-edit-lines" rows={Math.max(4, s.lines.length + 1)} value={editLines} onChange={(e) => setEditLines(e.target.value)} aria-label={t.session.linesLabel} />
            <div className="row">
              <button type="button" className="btn sm primary" onClick={() => { patch((x) => { x.lines = editLines.split("\n").map((l) => l.trim()).filter(Boolean); }); setEditLines(null); }}>{t.session.save}</button>
              <button type="button" className="btn sm ghost" onClick={() => setEditLines(null)}>{t.common.cancel}</button>
            </div>
          </>
        )}
        <textarea className="field mono" id="s-free" value={free} onChange={(e) => setFree(e.target.value)} placeholder={t.session.freePh} aria-label={t.session.newLineLabel} />
        {freePreview.length > 0 && <div className="preview"><b className="warn">{t.session.pendingPreview}</b>{freePreview.map((l, i) => <LineView key={i} parsed={parseLine(l)} />)}</div>}
        <div className="row">
          <button type="button" className="btn" disabled={!freePreview.length} onClick={() => { patch((x) => { x.lines.push(...freePreview); }); setFree(""); }}>{t.session.addToSession}</button>
        </div>
      </section>

      <section className="card">
        <div className="row between">
          <span className="blk-label">{t.session.activities}</span>
          <button type="button" className="btn sm ghost" onClick={() => nav.openActivity(s.date)}>{t.week.plusActivity}</button>
        </div>
        {s.activities.length ? s.activities.map((a) => (
          <div key={a.id} className="row between nowrap">
            <ActivityLine {...a} />
            <button type="button" className="btn sm ghost" aria-label={t.session.removeLabel(a.label)} onClick={() => patch((x) => { x.activities = x.activities.filter((y) => y.id !== a.id); })}>{t.session.remove}</button>
          </div>
        )) : <span className="small">{t.session.activitiesHint}</span>}
      </section>

      <section className="card">
        {s.startedAt && s.finishedAt && <span className="small mono">{t.enhancements.duration} · {fmtClock(elapsed)}</span>}
        <label className="lbl" htmlFor="s-effort">{t.enhancements.effort}
          <select className="field" id="s-effort" value={s.effort ?? "none"} onChange={event => patch(x => { x.effort = event.target.value === "none" ? undefined : event.target.value as Session["effort"]; })}>
            {(["none", "easy", "normal", "hard"] as const).map(key => <option key={key} value={key}>{t.enhancements.efforts[key]}</option>)}
          </select>
        </label>
        <label className="lbl" htmlFor="s-note">{t.session.note}
          <textarea className="field" id="s-note" value={s.note} placeholder={t.session.notePh} onChange={(e) => patch((x) => { x.note = e.target.value; })} />
        </label>
        {live && pending}
        <div className="row between">
          {live
            ? <button type="button" className="btn primary" onClick={finish}>{t.session.finish}</button>
            : <button type="button" className="btn primary" onClick={close}>{t.session.close}</button>}
          <Confirm label={t.session.delete} confirmLabel={t.session.deleteConfirm} onConfirm={() => {
            stopGuidedHere();
            update((d) => { d.sessions = d.sessions.filter((y) => y.id !== s.id); d.activeId = null; for (const key of Object.keys(d.drafts)) if (key.startsWith(`session:${s.id}:`)) delete d.drafts[key]; });
            stopRest();
            void approveArchives([s.id]);
            toast(t.session.deleted);
            nav.go("today");
          }} />
        </div>
      </section>
    </div>
  );
}
