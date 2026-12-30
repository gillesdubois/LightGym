import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Nav } from "../App";
import { createSession } from "../lib/sessions";
import { getData, migrate, replaceAll, update } from "../lib/store";
import { parseProgram } from "../lib/program";
import SessionView from "../views/SessionView";
import ToolsView from "../views/ToolsView";
import CalendarView from "../views/CalendarView";

// Static rendering checks the initial controls and labels; it does not simulate browser interactions.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return { ...actual, useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot() };
});
const nav: Nav = { go: vi.fn(), openActivity: vi.fn(), openPlan: vi.fn(), preview: vi.fn(), startSession: vi.fn(), openSession: vi.fn() };
beforeEach(() => { replaceAll(migrate({ settings: { lang: "fr" } })); });

describe("initial view rendering", () => {
  it("labels the next set and retains the position of an empty correction", () => {
    const template = parseProgram("## Strength\n- Squat 3x [8]", getData().settings).templates[0];
    const session = createSession("2026-12-06", template);
    session.blocks[0].values = ["7", ""];
    update(d => {
      d.sessions = [session];
      d.drafts[`session:${session.id}:inputs`] = JSON.stringify({ [session.blocks[0].id]: "6" });
    });
    const html = renderToStaticMarkup(<SessionView data={getData()} nav={nav} session={session} preview={null} onBack={vi.fn()} />);
    expect(html).toContain('aria-label="Série 3 sur 3');
    expect(html).toContain("Valider la série 3");
    expect(html).toContain("Série 2 vide");
    expect(html).toContain("résultat non validé");
  });
  it("identifies pending free lines at both finish actions without adding them", () => {
    const template = parseProgram("## Strength\n- Squat 1x [8]", getData().settings).templates[0];
    const session = createSession("2026-12-06", template);
    session.blocks[0].values = ["8"];
    update(d => {
      d.settings.lang = "en";
      d.sessions = [session];
      d.drafts[`session:${session.id}:free`] = JSON.stringify("A note");
    });
    const render = () => renderToStaticMarkup(<SessionView data={getData()} nav={nav} session={session} preview={null} onBack={vi.fn()} />);
    const html = render();
    expect(html).toContain("Preview · Pending addition");
    expect(html.match(/Pending lines will be left out/g)).toHaveLength(2);
    expect(getData().sessions[0].lines).toEqual([]);
    update(d => { d.drafts[`session:${session.id}:free`] = JSON.stringify("  "); });
    expect(render()).not.toContain("Pending lines");
  });
  it("offers one guided timer for a mobility block with bracketed durations", () => {
    const text = "## Morning flow\nBlock 1 · mobility | rest 0:10\n- Standing [1:00]\n- Twist [0:45 / side]";
    const template = parseProgram(text, getData().settings).templates[0];
    const session = createSession("2026-12-06", template);
    const html = renderToStaticMarkup(<SessionView data={getData()} nav={nav} session={session} preview={null} onBack={vi.fn()} />);
    expect(html.match(/>Lancer le minuteur</g)).toHaveLength(1);
    expect(html).toContain("3 étapes · Durée totale 2:30");
    expect(html).not.toContain("Compte à rebours");
  });
  it("offers a countdown, previous results and explicit logging for a timed set", () => {
    const text = "## Holds\n- Plank 3x [30s]";
    const template = parseProgram(text, getData().settings).templates[0];
    const previous = createSession("2026-12-01", template, "manual");
    previous.blocks[0].values = ["25s"];
    const session = createSession("2026-12-06", template);
    update(d => { d.programText = text; d.sessions = [previous, session]; });
    const html = renderToStaticMarkup(<SessionView data={getData()} nav={nav} session={session} preview={null} onBack={vi.fn()} />);
    expect(html).toContain("Compte à rebours");
    expect(html).toContain("Valider 30s");
    expect(html).toContain("Dernière fois");
    expect(html).toContain("25s");
    expect(html).toContain("Adapter cette séance");
    expect(html).toContain("Ressenti (facultatif)");
  });
  it("offers a separate countdown within a mixed superset", () => {
    const template = parseProgram("## Core\nSuperset | 3 rounds\n- Push-ups [10]\n- Plank [30s]", getData().settings).templates[0];
    const session = createSession("2026-12-06", template);
    update(d => { d.sessions = [session]; });
    const html = renderToStaticMarkup(<SessionView data={getData()} nav={nav} session={session} preview={null} onBack={vi.fn()} />);
    expect(html.match(/>Compte à rebours</g)).toHaveLength(1);
    expect(html).toContain("Valider 10/30s");
  });
  it("renders preserved program drafts and proper tab/panel associations", () => {
    update(d => { d.drafts.program = JSON.stringify("## Unsaved program\n- Squat 3x [10]"); });
    const html = renderToStaticMarkup(<ToolsView data={getData()} section="programme" setSection={vi.fn()} />);
    expect(html).toContain("Unsaved program");
    expect(html).toContain("Brouillon conservé");
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain("aria-controls=");
  });
  it("keeps Notion in a separate Sync tab in both languages", () => {
    for (const [lang, tab, label] of [["fr", "Synchro", "Connecter cet appareil"], ["en", "Sync", "Connect this device"]] as const) {
      update(d => { d.settings.lang = lang; });
      const settings = renderToStaticMarkup(<ToolsView data={getData()} section="reglages" setSection={vi.fn()} />);
      expect(settings).toContain(`>${tab}</button>`);
      expect(settings).not.toContain("Notion");
      expect(settings).not.toContain('type="password"');
      const html = renderToStaticMarkup(<ToolsView data={getData()} section="synchro" setSection={vi.fn()} />);
      expect(html).toContain(label);
      expect(html).toContain("LightGym ID");
      expect(html).toContain('type="password"');
    }
  });
  it("renders the weekly review, backup tools and both interface languages", () => {
    const html = renderToStaticMarkup(<ToolsView data={getData()} section="bilan" setSection={vi.fn()} />);
    expect(html).toContain("Bilan de la semaine");
    expect(renderToStaticMarkup(<ToolsView data={getData()} section="sauvegarde" setSection={vi.fn()} />)).toContain("Dernier export demandé");
    update(d => { d.settings.lang = "en"; });
    expect(renderToStaticMarkup(<ToolsView data={getData()} section="bilan" setSection={vi.fn()} />)).toContain("Weekly review");
    expect(renderToStaticMarkup(<CalendarView data={getData()} nav={nav} initialDate={null} />)).toContain("History view");
  });
});
