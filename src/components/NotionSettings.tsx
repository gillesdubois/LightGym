import { useState } from "react";
import { toast } from "../lib/device";
import { DICTS, useT } from "../lib/i18n";
import { approveArchives, connectNotion, disconnectNotion, includeHistory, retryNotion, setNotionSync, useNotion } from "../lib/notion";
import { useData } from "../lib/store";
import { ProgramConflict } from "./ProgramVersions";
import { Confirm } from "./common";

export default function NotionSettings() {
  const t = useT();
  const n = t.tools.notion;
  const sync = useNotion();
  const [database, setDatabase] = useState("");
  const [token, setToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [change, setChange] = useState<{ syncSessions?: boolean; syncProgram?: boolean; twoWay?: boolean } | null>(null);
  const [switching, setSwitching] = useState(false);
  const c = sync.connection;
  const data = useData();
  const hasProgram = !!data.programText.trim();
  const sessions = change?.syncSessions ?? c?.syncSessions ?? true;
  const program = change?.syncProgram ?? c?.syncProgram ?? false;
  const twoWay = change?.twoWay ?? c?.twoWay ?? false;
  const busy = sync.sending || change !== null;
  const toggle = async (key: "syncSessions" | "syncProgram" | "twoWay", enabled: boolean) => {
    setSwitching(false);
    setChange({ [key]: enabled });
    try { await setNotionSync(key, enabled); } finally { setChange(null); }
  };
  const pairing = !c?.token || sync.error === "token" || sync.error === "access";
  const sessionState = !sessions ? n.off : sync.pendingSessions ? n.pending(sync.pendingSessions) : sync.review.length ? n.reviewNeeded : n.current;
  const programState = !program ? n.off : sync.programError || sync.programReview ? n.reviewNeeded
    : sync.programPending ? n.waiting : !hasProgram ? n.empty : n.current;
  return (
    <section className="card notion">
      <div className="row between">
        <h3 className="h2">{n.title}</h3>
        <span className={pairing ? "pill" : "pill done"}>{pairing ? n.disconnected : n.connected}</span>
      </div>
      {c && <b>{c.name}</b>}
      {sync.error && <p className="warn" role="alert">{n.errors[sync.error]}</p>}
      {pairing && (
        <form className="stack" onSubmit={async event => {
          event.preventDefault();
          setConnecting(true);
          try { await connectNotion(database, token); } finally { setToken(""); setConnecting(false); }
        }}>
          <p className="small">{n.help}</p>
          <label className="lbl">{n.database}
            <input className="field" value={database} onChange={event => setDatabase(event.target.value)} autoCapitalize="none" spellCheck={false} required />
          </label>
          <label className="lbl">{n.token}
            <input className="field" type="password" autoComplete="off" value={token} onChange={event => setToken(event.target.value)} required />
          </label>
          <p className="small">{n.deviceToken}</p>
          <div className="row"><button className="btn primary" disabled={connecting || !token.trim() || !database.trim()}>{connecting ? n.connecting : n.connect}</button></div>
        </form>
      )}
      {c && !pairing && <>
        <div className="sync-options" role="group" aria-label={n.options}>
          <label>
            <input type="checkbox" aria-label={n.sessions} checked={sessions} disabled={busy} onChange={event => void toggle("syncSessions", event.target.checked)} />
            {n.sessions}
            <span className="small">{sessionState}</span>
          </label>
          <label>
            <input type="checkbox" aria-label={n.program} checked={program} disabled={busy} onChange={event => void toggle("syncProgram", event.target.checked)} />
            {n.program}
            <span className="small">{programState}</span>
          </label>
        </div>
        <fieldset className="sync-mode" disabled={busy}>
          <legend>{n.mode}</legend>
          <label><input type="radio" name="program-sync" checked={!twoWay}
            onChange={() => program ? setSwitching(true) : void toggle("twoWay", false)} />
            <span>{n.upload}</span><span className="small">LightGym → Notion</span></label>
          <label><input type="radio" name="program-sync" checked={twoWay}
            onChange={() => void toggle("twoWay", true)} />
            <span>{n.both}</span><span className="small">LightGym ↔ Notion</span></label>
        </fieldset>
        {switching && <div className="stack">
          <p className="warn">{n.switchWarning}</p>
          <div className="row">
            <button type="button" className="btn sm" disabled={busy} onClick={() => void toggle("twoWay", false)}>{n.switchConfirm}</button>
            <button type="button" className="btn sm ghost" onClick={() => setSwitching(false)}>{t.common.cancel}</button>
          </div>
        </div>}
        <p className="small">{!program ? n.enableProgram : twoWay ? n.bothHelp : !hasProgram ? n.emptyHelp : n.programHelp}</p>
        {twoWay && program && <p className="small">{n.formatHelp}</p>}
        {program && twoWay && sync.programReview && <ProgramConflict review={sync.programReview}
          key={JSON.stringify(sync.programReview)} disabled={busy || sync.offline} />}
        {sync.programError && <p className="warn" role="alert">{n.program} · {n.errors[sync.programError.code]}</p>}
        <div role="status" className="small">
          {program && twoWay && hasProgram && <p>{n.origin} · {data.programFromNotion ? "Notion" : "LightGym"}</p>}
          {program && twoWay && c.programSyncAt && <p>{n.checked} {new Date(c.programSyncAt).toLocaleString(t.locale)}</p>}
          {n.last} · {c.lastSync ? new Date(c.lastSync).toLocaleString(t.locale) : n.never}
          {sync.offline ? <p>{n.offline}</p> : sync.sending && <p>{twoWay && sync.programPending ? n.reading : n.sending}</p>}
        </div>
        <button className="btn primary" disabled={busy || sync.offline || (!sessions && !program)}
          onClick={() => { retryNotion(); toast(n.requested); }}>
          {sync.error || sync.programError ? n.retry : n.syncNow}
        </button>
        {sessions && sync.history > 0 && <button className="btn" onClick={() => void includeHistory()}>{n.history(sync.history)}</button>}
        {sessions && sync.review.length > 0 && <details>
          <summary>{n.review} ({sync.review.length})</summary>
          <ul>{sync.review.map(row => <li key={row.id}>{row.title}</li>)}</ul>
          <Confirm key={JSON.stringify(sync.review.map(row => row.id))} label={n.archive} confirmLabel={n.archiveConfirm} onConfirm={() => { void approveArchives(sync.review.map(row => row.id)); }} />
        </details>}
        {program && hasProgram && <p className="note">{n.chatHint(DICTS[c.lang].tools.notion.pageTitle)}</p>}
      </>}
      <details>
        <summary>{n.setupHelp}</summary>
        <ol>{n.steps.map(step => <li key={step}>{step}</li>)}</ol>
        <a href="https://www.notion.so/profile/integrations" target="_blank" rel="noreferrer">{n.manage}</a>
      </details>
      <p className="small"><a href="https://help.openai.com/en/articles/12532955-notion-app-and-setup-in-chatgpt" target="_blank" rel="noreferrer">{n.chatHelp}</a></p>
      {c && <button className="btn sm ghost start" onClick={() => void disconnectNotion()}>{n.disconnect}</button>}
    </section>
  );
}
