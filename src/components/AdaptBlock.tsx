import { adaptSessionBlock } from "../lib/sessions";
import { useState } from "react";
import { toast } from "../lib/device";
import { useT } from "../lib/i18n";
import { parseDuration, parseProgram, replaceProgramBlock } from "../lib/program";
import { type Block, type Data, update, useDraft } from "../lib/store";
import { Confirm } from "./common";

export default function AdaptBlock({ block, sessionId, data, onApply }: { block: Block; sessionId: string; data: Data; onApply: (id: string) => void }) {
  const t = useT();
  const e = t.enhancements;
  const [destination, setDestination] = useState("");
  const draftKey = `session:${sessionId}:adapt:${block.id}:inputs`;
  const initial: Record<string, string> = { sets: String(Math.max(block.sets, block.values.length + 1)), rest: String(block.rest) };
  block.exos.forEach((exo, i) => { initial[`name${i}`] = exo.name; initial[`target${i}`] = exo.target; });
  const [fields, setFields] = useDraft(draftKey, initial);
  const field = (key: string) => fields[key] ?? initial[key] ?? "";
  const change = (key: string, value: string) => setFields(current => ({ ...current, [key]: value }));
  const templates = parseProgram(data.programText, data.settings).templates;
  let dirtyProgram = false;
  try { dirtyProgram = data.drafts.program !== undefined && JSON.parse(data.drafts.program) !== data.programText; } catch { dirtyProgram = true; }
  const sets = Number(field("sets")), rest = Number(field("rest"));
  const valid = Number.isInteger(sets) && sets >= Math.max(1, block.values.length + 1) && sets <= 100 && Number.isFinite(rest) && rest >= 0 && rest <= 86400
    && block.exos.every((_, i) => field(`name${i}`).trim() && (block.kind !== "timed" || parseDuration(field(`target${i}`))));
  const adapted: Block = { ...block, sets, rest, exos: block.exos.map((exo, i) => {
    const target = field(`target${i}`);
    const duration = block.kind === "timed" ? parseDuration(target) : null;
    return { ...exo, name: field(`name${i}`).trim(), target, seconds: duration?.seconds, perSide: duration?.perSide };
  }) };
  return <details>
    <summary>{e.adapt}</summary>
    <p className="small">{e.adaptHint}</p>
    {block.values.length > 0 && <p className="small">{e.adaptRemaining}</p>}
    <div className="grid2">
      <label className="lbl">{e.setsCount}<input className="field mono" type="number" min={Math.max(1, block.values.length + 1)} max="100" value={field("sets")} onChange={event => change("sets", event.target.value)} /></label>
      <label className="lbl">{e.restSeconds}<input className="field mono" type="number" min="0" max="86400" value={field("rest")} onChange={event => change("rest", event.target.value)} /></label>
    </div>
    {block.exos.map((_, i) => <div key={i} className="grid2">
      <label className="lbl">{e.exerciseName}<input className="field" value={field(`name${i}`)} onChange={event => change(`name${i}`, event.target.value)} /></label>
      <label className="lbl">{e.exerciseTarget}<input className="field" value={field(`target${i}`)} onChange={event => change(`target${i}`, event.target.value)} /></label>
    </div>)}
    <button type="button" className="btn sm primary" disabled={!valid} onClick={() => {
      let id = block.id;
      update(d => {
        const session = d.sessions.find(s => s.id === sessionId);
        if (!session) return;
        id = adaptSessionBlock(session, block.id, adapted) ?? block.id;
        delete d.drafts[draftKey];
      });
      onApply(id);
    }}>{e.applySession}</button>
    {!!templates.length && <>
      <label className="lbl">{e.chooseProgramBlock}<select className="field" value={destination} onChange={event => setDestination(event.target.value)}>
        <option value="">—</option>
        {templates.flatMap(tpl => tpl.blocks.map((b, i) => <option key={`${tpl.id}:${i}`} value={JSON.stringify([tpl.id, i])}>{tpl.title} · {b.label}</option>))}
      </select></label>
      {dirtyProgram ? <p className="small">{e.programConflict}</p> : destination && valid && <Confirm label={e.saveProgramBlock} confirmLabel={e.saveProgramBlock} className="btn sm" onConfirm={() => {
        const [templateId, index] = JSON.parse(destination) as [string, number];
        const next = replaceProgramBlock(data.programText, data.settings, templateId, index, adapted);
        if (next === null) { toast(e.programConflict); return; }
        update(d => { d.programText = next; delete d.drafts.program; });
        toast(e.programUpdated);
      }} />}
    </>}
  </details>;
}
