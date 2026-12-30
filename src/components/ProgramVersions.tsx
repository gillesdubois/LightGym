import { useState } from "react";
import { toast } from "../lib/device";
import { useT } from "../lib/i18n";
import { resolveProgram } from "../lib/notion";
import { notionProgramText, type ProgramReview } from "../lib/notionProgram";
import { hasProgramDraft, replaceSavedProgram, useData } from "../lib/store";
import { Confirm } from "./common";

export function ProgramHistory() {
  const t = useT();
  const n = t.tools.notion;
  const data = useData();
  const dirty = hasProgramDraft(data);
  return <details className="card program-versions">
    <summary>{n.versions} ({data.programHistory.length})</summary>
    <p className="small">{!data.programHistory.length ? n.noVersions : dirty ? n.draftBlock : n.restoreHint}</p>
    {data.programHistory.map((version, i) => <details key={`${version.at}-${i}`}>
      <summary>{new Date(version.at).toLocaleString(t.locale)} · {version.fromNotion ? "Notion" : "LightGym"}</summary>
      <pre>{version.text}</pre>
      {!dirty && version.text !== data.programText && <Confirm label={n.restore} confirmLabel={n.confirmRestore} className="btn sm"
        onConfirm={() => toast(replaceSavedProgram(version.text) ? n.restored : n.errors.storage)} />}
    </details>)}
  </details>;
}

// Highlight unmatched lines in order. Bound the comparison for unusually long imports.
function compare(local: string, remote: string) {
  const a = notionProgramText(local).split("\n"), b = remote.split("\n");
  const left = new Set<number>(), right = new Set<number>();
  if (a.length * b.length <= 500000) {
    const lengths = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { left.add(i++); right.add(j++); }
      else if (lengths[i + 1][j] > lengths[i][j + 1]) i++;
      else j++;
    }
  }
  return [{ lines: a, unchanged: left }, { lines: b, unchanged: right }];
}

function Differences({ review }: { review: ProgramReview }) {
  const t = useT();
  const localAt = useData().programUpdatedAt;
  return <>{compare(review.local, review.remote).map(({ lines, unchanged }, i) => {
    const at = i ? review.remoteAt : localAt;
    return <div key={i}>
      <b>{i ? "Notion" : "LightGym"}</b>{at && <span className="small"> · {new Date(at).toLocaleString(t.locale)}</span>}
      <pre>{lines.map((line, index) => <span className={unchanged.has(index) ? "" : "changed"} key={index}>{line}{"\n"}</span>)}</pre>
    </div>;
  })}</>;
}

export function ProgramConflict({ review, disabled }: { review: ProgramReview; disabled: boolean }) {
  const t = useT();
  const n = t.tools.notion;
  const [later, setLater] = useState(false);
  const [show, setShow] = useState(false);
  const data = useData();
  if (later) return <button className="btn" onClick={() => setLater(false)}>{n.resumeReview}</button>;
  const draft = hasProgramDraft(data);
  return <div className="stack program-versions">
    <p role="alert" className="warn">{n.programIssues[review.reason]}</p>
    {review.reason !== "draft" && <>
      {review.remote && <details onToggle={event => setShow(event.currentTarget.open)}>
        <summary>{n.differences}</summary>
        {show && <Differences review={review} />}
      </details>}
      {draft && <p className="small">{n.programIssues.draft}</p>}
      {!disabled && !draft && review.local === data.programText && <>
        {review.local.trim() && <Confirm className="btn" label={review.pageId ? n.local : n.recreate}
          confirmLabel={review.pageId ? n.confirmLocal : n.recreate} onConfirm={() => void resolveProgram({ review, keep: "local" })} />}
        {review.remote && <Confirm className="btn" label={n.remote} confirmLabel={n.confirmRemote}
          onConfirm={() => void resolveProgram({ review, keep: "remote" })} />}
      </>}
      <button className="btn ghost sm" onClick={() => setLater(true)}>{n.later}</button>
    </>}
  </div>;
}
