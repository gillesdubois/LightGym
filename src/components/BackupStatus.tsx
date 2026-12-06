import { ddmmyyyy, toISO } from "../lib/dates";
import { downloadText } from "../lib/device";
import { useT } from "../lib/i18n";
import { type Data, update } from "../lib/store";

export function exportBackup(data: Data): void {
  const at = Date.now();
  downloadText(`lightgym-${toISO(new Date(at))}.json`, JSON.stringify({ ...data, lastExportAt: at }, null, 2), "application/json");
  update(d => { d.lastExportAt = at; });
}
export function backupDue(data: Data): boolean {
  return data.sessions.length >= 5 && (!data.lastExportAt || Date.now() - data.lastExportAt >= 7 * 86400000);
}
export default function BackupStatus({ data }: { data: Data }) {
  const t = useT();
  return <div className="stack">
    <span className="small">{t.enhancements.lastExport} : {data.lastExportAt ? ddmmyyyy(toISO(new Date(data.lastExportAt))) : t.enhancements.neverExported}</span>
    <span className="small">{t.enhancements.backupReminder}</span>
    <button type="button" className="btn sm start" onClick={() => exportBackup(data)}>{t.tools.backup.export}</button>
  </div>;
}
