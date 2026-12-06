import type { Nav, Tab } from "../App";
import { useT } from "../lib/i18n";
import { setTimer, useTimers } from "../lib/timers";

export default function TimerReturnBanner({ nav, tab, activeId }: { nav: Nav; tab: Tab; activeId: string | null }) {
  useTimers();
  const t = useT();
  if (!setTimer) return null;
  const id = setTimer.key.split(":")[0];
  if (tab === "seance" && activeId === id) return null;
  return <div className="banner"><button type="button" className="btn sm" onClick={() => nav.openSession(id)}>{t.enhancements.timerReturn}</button></div>;
}
