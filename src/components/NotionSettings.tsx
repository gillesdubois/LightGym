import { useState } from "react";
import { useT } from "../lib/i18n";
import { approveArchives, connectNotion, disconnectNotion, includeHistory, retryNotion, useNotion } from "../lib/notion";
import { Confirm } from "./common";

export default function NotionSettings() {
  const t = useT();
  const n = t.tools.notion;
  const sync = useNotion();
  const [database, setDatabase] = useState("");
  const [token, setToken] = useState("");
  const [connecting, setConnecting] = useState(false);
  const c = sync.connection;
  return (
    <section className="card">
      <h3>{n.title}</h3>
      <p className="small">{n.help}</p>
      {(!c || sync.error === "token" || sync.error === "access" || (c && !c.token)) && (
        <form className="stack" onSubmit={async event => {
          event.preventDefault();
          setConnecting(true);
          try { await connectNotion(database, token); } finally { setToken(""); setConnecting(false); }
        }}>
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
      <p className="small" role="status">{c ? <>{n.connected} · <b>{c.name}</b><br/>
        {n.last} · {c.lastSync ? new Date(c.lastSync).toLocaleString(t.locale) : n.never}<br/>
        {n.pending(sync.pending)}{sync.offline ? " · " + n.offline : sync.sending ? " · " + n.sending : ""}
      </> : n.disconnected}</p>
      {sync.error && <p className="note" role="alert">{n.errors[sync.error]}</p>}
      {c && <>
        {sync.review.length > 0 && <details>
          <summary>{n.review} ({sync.review.length})</summary>
          <ul>{sync.review.map(row => <li key={row.id}>{row.title}</li>)}</ul>
          <Confirm key={JSON.stringify(sync.review.map(row => row.id))} label={n.archive} confirmLabel={n.archiveConfirm} onConfirm={() => { void approveArchives(sync.review.map(row => row.id)); }} />
        </details>}
        <div className="row">
          {sync.history > 0 && <button className="btn" onClick={() => void includeHistory()}>{n.history(sync.history)}</button>}
          {sync.error && <button className="btn" onClick={retryNotion}>{n.retry}</button>}
          <button className="btn ghost" onClick={() => void disconnectNotion()}>{n.disconnect}</button>
        </div>
      </>}
      <details>
        <summary>{n.setupHelp}</summary>
        <ol>{n.steps.map(step => <li key={step}>{step}</li>)}</ol>
        <a href="https://www.notion.so/profile/integrations" target="_blank" rel="noreferrer">{n.manage}</a>
      </details>
      <p className="small"><a href="https://help.openai.com/en/articles/12532955-notion-app-and-setup-in-chatgpt" target="_blank" rel="noreferrer">{n.chatHelp}</a></p>
    </section>
  );
}
