import type { Lang } from "./dates";
import { DICTS } from "./i18n";
import { createNotionPage, findNotionPage, readNotionMarkdown, updateNotionMarkdown } from "./notionApi";
import { parseProgram } from "./program";
import { getData, getSaveFailed, hasProgramDraft, replaceSavedProgram, type Data } from "./store";

export const programId = "lightgym:current-program";
type SavedProgram = Pick<Data, "programText" | "programUpdatedAt">;
interface ProgramConnection {
  source: string;
  lang: Lang;
  programHash?: string; // Exact outgoing payload, also present on older devices.
  programBase?: string; // Shared program content, independent of presentation.
}

export interface ProgramReview {
  reason: "conflict" | "missing" | "cleared" | "draft";
  source: string;
  pageId?: string;
  local: string;
  remote: string;
  remoteAt?: number;
}
export interface ProgramChoice { review: ProgramReview; keep: "local" | "remote" }

export async function fingerprint(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
}

/** Remove only presentation syntax, keeping headings, exercise lines, targets and cues. */
export function notionProgramText(markdown: string) {
  return markdown.replace(/\r\n?/g, "\n").replace(/<br\s*\/?>/gi, "\n")
    .replace(/<empty-block\s*\/>/gi, "")
    .replace(/\\([\\*\[\]~_#>|+\-.()])/g, "$1")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/^[ \t]*(?:Dernière modification|Last changed)\s*·\s*\d{4}-\d\d-\d\d \d\d:\d\d UTC\s*(?:\n|$)/i, "")
    .split("\n").map(line => line.trim().replace(/^[*•]\s+/, "- ")).join("\n").trim();
}

function normalized(text: string) {
  return notionProgramText(text).normalize("NFC").split("\n").filter(Boolean).map(line => line.replace(/\s+/g, " ")).join("\n");
}

export async function programSnapshot(lang: Lang, data: SavedProgram) {
  const n = DICTS[lang].tools.notion;
  const stamp = data.programUpdatedAt ? new Date(data.programUpdatedAt) : null;
  const date = stamp && Number.isFinite(stamp.getTime()) ? stamp.toISOString().slice(0, 16).replace("T", " ") : "";
  const markdown = (date ? `**${n.updated}** · ${date} UTC\n\n` : "") + data.programText;
  const payload = { id: programId, title: n.pageTitle, markdown };
  const hash = await fingerprint(JSON.stringify(payload));
  return { payload, hash };
}

export const programKey = (text: string) => fingerprint(normalized(text));

function validProgram(text: string, data: Data) {
  if (!text || /<\/?[a-z][^>]*>|^```/im.test(text)) return false;
  const { templates, warnings } = parseProgram(text, data.settings);
  return templates.length > 0 && !warnings.length && templates.every(t => t.blocks.every(b =>
    b.sets > 0 && Number.isSafeInteger(b.sets) && b.exos.every(e => e.name.trim())));
}

type Outcome =
  | { kind: "stale" }
  | { kind: "review"; review: ProgramReview }
  | { kind: "same" | "sent" | "received"; hash: string; base: string };

// Always read before writing, including on first enable, reconnect and explicit
// resolution. A decision only applies to the two versions the user reviewed.
export async function reconcileProgram(c: ProgramConnection, token: string, data: Data, choice?: ProgramChoice): Promise<Outcome> {
  const local = data.programText;
  const snapshot = await programSnapshot(c.lang, data);
  const localKey = await programKey(local);
  const page = await findNotionPage(token, c.source, programId);
  const raw = page ? await readNotionMarkdown(token, page.id) : "";
  const remote = notionProgramText(raw);
  if (page && !validProgram(remote, data)) throw new Error("invalidProgram");
  const remoteKey = await programKey(remote);
  const edited = Date.parse(page?.last_edited_time ?? "");
  const remoteAt = Number.isFinite(edited) ? edited : undefined;
  const review = (reason: ProgramReview["reason"]): Outcome => ({
    kind: "review", review: { reason, local, remote, pageId: page?.id, source: c.source, remoteAt },
  });
  const stale = () => getSaveFailed() || getData().programText !== local || getData().programUpdatedAt !== data.programUpdatedAt
    || getData().drafts.program !== data.drafts.program;
  if (stale()) return { kind: "stale" };

  if (page && localKey === remoteKey) return { kind: "same", hash: snapshot.hash, base: localKey };
  const seen = choice?.review;
  const keep = seen && seen.source === c.source && seen.pageId === page?.id && seen.local === local && seen.remote === remote
    ? choice.keep : undefined;
  if (!page) {
    if (!local.trim() && !c.programBase && !c.programHash) return { kind: "same", hash: "", base: "" };
    if ((c.programBase || c.programHash) && keep !== "local") return review("missing");
  } else {
    const base = c.programBase || (snapshot.hash === c.programHash ? localKey : undefined);
    if (!local.trim() && (base || c.programHash) && !keep) return review("cleared");
    if (local.trim() && base !== localKey && base !== remoteKey && !keep) return review("conflict");
    if (keep === "remote" || (!keep && (!local.trim() || localKey === base))) {
      if (hasProgramDraft(data)) return review("draft");
      const at = remoteAt ?? Date.now();
      const received = await programSnapshot(c.lang, { programText: remote, programUpdatedAt: at });
      if (stale()) return { kind: "stale" };
      if (!replaceSavedProgram(remote, true, at)) throw new Error("storage");
      return { kind: "received", hash: received.hash, base: remoteKey };
    }
  }

  if (!validProgram(local, data)) throw new Error("invalidProgram");
  if (page) {
    const written = await updateNotionMarkdown(token, page.id, raw, snapshot.payload.markdown);
    if (normalized(written) !== normalized(local)) throw new Error("incomplete");
  } else {
    await createNotionPage(token, c.source, programId, snapshot.payload);
  }
  return { kind: "sent", hash: snapshot.hash, base: localKey };
}
