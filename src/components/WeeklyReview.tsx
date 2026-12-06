import { addDays } from "../lib/dates";
import { useT } from "../lib/i18n";
import { weeklySummary } from "../lib/sessions";
import type { Data } from "../lib/store";

export default function WeeklyReview({ data, monday }: { data: Data; monday: string }) {
  const t = useT();
  const e = t.enhancements;
  const current = weeklySummary(data, monday);
  const previous = weeklySummary(data, addDays(monday, -7));
  return <section className="card">
    <span className="blk-label">{e.weeklyReview}</span>
    <div className="stats">
      <div className="stat"><b>{current.sessions}</b><span>{e.completed}</span></div>
      <div className="stat"><b>{current.sets}</b><span>{e.exerciseSets}</span></div>
      <div className="stat"><b>{current.pending}</b><span>{e.pending}</span></div>
      <div className="stat"><b>{current.minutes}</b><span>{e.minutes}</span></div>
    </div>
    <span className="small">{e.previousWeek} : {previous.sessions} {t.history.sessions} · {previous.sets} {e.exerciseSets.toLowerCase()} · {previous.minutes} min</span>
    <span className="small">{e.durationHint}</span>
  </section>;
}
