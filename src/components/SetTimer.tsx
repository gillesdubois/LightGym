import { useState } from "react";
import { fmtClock } from "../lib/dates";
import { keepScreenOn, unlockAudio } from "../lib/device";
import { useT } from "../lib/i18n";
import { cancelSetTimer, finishSetTimer, setTimer, setTimerElapsed, startSetTimer, toggleSetTimer, useTimers } from "../lib/timers";

export default function SetTimer({ timerKey, seconds, name, onUse }: { timerKey: string; seconds: number; name: string; onUse: (seconds: number) => void }) {
  const t = useT();
  const e = t.enhancements;
  useTimers();
  const [duration, setDuration] = useState(String(seconds));
  const mine = setTimer?.key === timerKey;
  const busy = setTimer !== null && !mine;
  const elapsed = mine ? setTimerElapsed() : 0;
  const done = mine && setTimer!.stoppedAt !== null;
  const paused = mine && setTimer!.pausedAt !== null;
  const time = mine && setTimer!.mode === "countdown" ? Math.max(0, setTimer!.total - elapsed) : Math.max(0, elapsed);
  return (
    <div className="set-timer stack">
      <b className="small">{name}</b>
      {!mine ? <>
        <label className="lbl" htmlFor={`duration-${timerKey}`}>{e.seconds}
          <input className="field mono" id={`duration-${timerKey}`} type="number" min="1" max="86400" value={duration} onChange={event => setDuration(event.target.value)} />
        </label>
        <div className="row">
          <button type="button" className="btn sm" disabled={busy || !Number.isFinite(Number(duration)) || Number(duration) <= 0 || Number(duration) > 86400} onClick={() => { unlockAudio(); void keepScreenOn(); startSetTimer(timerKey, Number(duration)); }}>{e.countdown}</button>
          <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { unlockAudio(); void keepScreenOn(); startSetTimer(timerKey, seconds, "stopwatch"); }}>{t.session.holdStart}</button>
        </div>
        {busy && <span className="small">{e.timerBusy}</span>}
      </> : <>
        <span className="mono big-inline" role="timer" aria-label={name}>{elapsed < 0 ? t.session.holdIn(Math.ceil(-elapsed)) : fmtClock(time)}</span>
        {done && <span role="status">{e.timerReady}</span>}
        <div className="row">
          {!done && <>
            <button type="button" className="btn sm" onClick={() => { unlockAudio(); toggleSetTimer(); }}>{paused ? t.chrono.resume : t.chrono.pause}</button>
            <button type="button" className="btn sm" onClick={finishSetTimer}>{t.session.holdStop}</button>
          </>}
          {done && <button type="button" className="btn sm primary" onClick={() => { onUse(Math.max(0, Math.round(elapsed))); cancelSetTimer(); }}>{e.useTime(Math.max(0, Math.round(elapsed)))}</button>}
          <button type="button" className="btn sm ghost" onClick={cancelSetTimer}>{t.common.cancel}</button>
        </div>
        <span className="small">{e.timerHint}</span>
      </>}
    </div>
  );
}
