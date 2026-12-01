/**
 * Portal → Google Doc agenda mirroring.
 *
 * The portal is the source of truth for a client's agenda. Each client's
 * "Agenda 2026" Google Doc (Client.agendaDocUrl) is *regenerated* from the
 * RunnerAssignment rows: nightly from the daily cron, and on demand from the
 * "Actualizar Google Doc" button on the client agenda page.
 *
 * Only the part of the document from the first "MES ..." block down is replaced,
 * by ONE table styled like the agency's template (lib/agenda-doc-style.ts). The
 * header block (title, client name, "Presented by:", the EB logo, the company
 * lines) is never touched.
 *
 * The docs are owned by the agency; the service account
 * (ebpr-docs@ebpr-492704.iam.gserviceaccount.com) must be added as an **Editor**
 * on each one. Until that happens every write fails with a clean 403 result —
 * it never throws and never crashes the cron.
 */
import { allocateAgendaMonths } from "@/lib/agenda-months";
import { appendNewPautasToDoc } from "@/lib/agenda-doc-append";
import {
  AGENDA_TABLE_HEADER,
  MONTH_NAMES_ES,
  SERVICE_ACCOUNT_EMAIL_FALLBACK,
  formatFecha,
  formatHora,
  getDocsClient,
  type AgendaDocErrorKind,
} from "@/lib/agenda-doc-shared";
export { AGENDA_TABLE_HEADER, MONTH_NAMES_ES, SERVICE_ACCOUNT_EMAIL_FALLBACK, formatFecha, formatHora, getDocsClient };
export type { AgendaDocErrorKind };
import type { docs_v1 } from "googleapis";
import { db } from "@/lib/db";
import { clientSafeNotes } from "@/lib/client-safe-notes";
import { GOOGLE_NOT_CONFIGURED, extractDocId, getGoogleCredentials } from "@/lib/google-docs";
import { dayKeyInTz } from "@/components/runners/miami-time";
import {
  DATA_CELL_BG,
  DATA_ROW_MIN_HEIGHT_PT,
  HEADER_ROW_BG,
  MONTH_ROW_BG,
  MONTH_ROW_MIN_HEIGHT_PT,
  NUMBER_CELL_BG,
  baseTextRequests,
  cellBlockStyle,
  columnWidthRequests,
  pageFitRequests,
  fillCellRequests,
  mergeRowRequest,
  rowHeightStyle,
  type CellFill,
} from "@/lib/agenda-doc-style";


function serviceAccountEmail(): string {
  return getGoogleCredentials()?.client_email ?? SERVICE_ACCOUNT_EMAIL_FALLBACK;
}

// ─── Data model ──────────────────────────────────────────




export type AgendaRow = {
  /** 1-based position inside its month section. */
  number: number;
  /** Printed "#" — "4" or, for an activity worth several goals, "4, 5 y 6". */
  numberLabel?: string;
  /** Goals this row is worth (internal, for numbering). */
  value?: number;
  /** "Viernes\n01/23/26" */
  fecha: string;
  /** "8 PM" / "8:30 PM" / "—" */
  hora: string;
  lugar: string;
  item: string;
  estado: "Goal" | "Pending" | "Extra" | "Passed by client" | "GOLD" | "No asistió – Cancelación last minute";
};

export type AgendaSection = {
  /** 1-based across the sections present, not the calendar month. */
  monthNumber: number;
  /** "ENERO" … "DICIEMBRE" */
  monthName: string;
  /** "MES 1 (ENERO)" */
  heading: string;
  rows: AgendaRow[];
};



type AssignmentLike = {
  eventDate: Date;
  monthNumber?: number | null;
  agendaSequence?: number | null;
  createdAt?: Date;
  eventTime: Date | null;
  eventName: string;
  venueName: string | null;
  venueAddress: string | null;
  notes: string | null;
  status: string;
  runnerId: string | null;
  isGold?: boolean;
  isProposal?: boolean;
  noGoal?: boolean;
  cancelLastMinute?: boolean;
};

function estadoFor(a: AssignmentLike, now: Date): AgendaRow["estado"] {
  if (a.status === "CANCELLED") return a.cancelLastMinute ? "No asistió – Cancelación last minute" : "Passed by client";
  if (a.isGold) return "GOLD";
  if (a.isProposal) return "Pending";
  if (a.noGoal) return "Extra";
  return "Goal";
}

function joinLines(...parts: (string | null | undefined)[]): string {
  return parts
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join("\n");
}

/** Pure transform: assignments → month sections (cycle month of each pauta; see lib/agenda-months.ts). */
export function sectionsFromAssignments(
  assignments: AssignmentLike[],
  client: { monthlyTarget: number | null; cycleDay: number | null },
  now = new Date()
): AgendaSection[] {
  return allocateAgendaMonths(assignments, client).map((m) => ({
    monthNumber: m.monthNumber,
    monthName: m.monthName,
    heading: m.heading,
    rows: m.items.map((a, i) => {
      const dayKey = dayKeyInTz(a.eventDate);
      return {
        number: i + 1,
        fecha: formatFecha(dayKey),
        hora: formatHora(a.eventTime),
        lugar: joinLines(a.venueName, a.venueAddress),
        item: joinLines(a.eventName, a.notes),
        estado: estadoFor(a, now),
      };
    }),
  }));
}

/**
 * Loads a client's agenda and turns it into the doc's sections. Sections are the client's SERVICE
 * PERIODS (lib/service-periods.ts): "MES N (LABEL)" holds what was secured during that period,
 * each row showing the real date of the activity. Pautas nobody has placed yet go last, under
 * "POR ASIGNAR". Clients without periods fall back to the month allocation.
 */
export async function buildAgendaSections(clientId: string, now = new Date()): Promise<AgendaSection[]> {
  const [client, assignments, periods] = await Promise.all([
    db.client.findUnique({ where: { id: clientId }, select: { monthlyTarget: true, cycleDay: true } }),
    db.runnerAssignment.findMany({
      where: { clientId },
      orderBy: [{ eventDate: "asc" }],
      select: {
        eventDate: true,
        monthNumber: true,
        agendaSequence: true,
        createdAt: true,
        eventTime: true,
        eventName: true,
        venueName: true,
        venueAddress: true,
        notes: true,
        status: true,
        runnerId: true,
        periodId: true,
        goalValue: true,
        coversPeriod: true,
        deliverableId: true,
        isGold: true,
        isProposal: true,
        noGoal: true,
        cancelLastMinute: true,
      },
    }),
    db.servicePeriod.findMany({ where: { clientId }, orderBy: { number: "asc" }, select: { id: true, number: true, label: true, refMonth: true, target: true } }),
  ]);
  if (!periods.length) return sectionsFromAssignments(assignments, { monthlyTarget: client?.monthlyTarget ?? 0, cycleDay: client?.cycleDay ?? null }, now);
  const row = (a: (typeof assignments)[number], i: number): AgendaRow & { value?: number } => ({
    number: i + 1,
    fecha: formatFecha(dayKeyInTz(a.eventDate)),
    hora: formatHora(a.eventTime),
    lugar: joinLines(a.venueName, a.venueAddress),
    item: joinLines(a.eventName, clientSafeNotes(a.notes)),
    estado: estadoFor(a, now),
  });
  // Closed goals without a pauta (an interview, an article…) are achievements of the period too.
  // The "Meta de <mes> #N" count-only fillers are never listed in a client's doc.
  const linked = new Set((await db.runnerAssignment.findMany({ where: { clientId, deliverableId: { not: null } }, select: { deliverableId: true } })).map((x) => x.deliverableId));
  const goalOnly = (await db.deliverable.findMany({
    where: { clientId, isInternal: false, isClientVisible: true, status: { in: ["CONFIRMED", "IN_PROGRESS", "COMPLETED"] }, periodId: { not: null } },
    select: { id: true, title: true, dueDate: true, closedAt: true, eventTime: true, venueName: true, venueAddress: true, periodId: true, goalValue: true, coversPeriod: true, isGold: true },
  })).filter((g) => !linked.has(g.id) && !/^Meta de \p{L}+ #\d+/u.test(g.title));
  const linkedGoal = new Map((await db.deliverable.findMany({ where: { clientId }, select: { id: true, goalValue: true, coversPeriod: true, isGold: true } })).map((g) => [g.id, g]));
  const sections: AgendaSection[] = periods
    .map((p) => {
      const monthName = MONTH_NAMES_ES[p.refMonth - 1];
      const month = p.refMonth;
      const rows = assignments.filter((a) => (a.status !== "CANCELLED" || a.cancelLastMinute) && a.periodId === p.id).sort((x, y) => (x.agendaSequence ?? 1e9) - (y.agendaSequence ?? 1e9) || x.eventDate.getTime() - y.eventDate.getTime()).map((a, i) => { const g = a.deliverableId ? linkedGoal.get(a.deliverableId) : undefined; const r = row({ ...a, isGold: a.isGold || !!g?.isGold }, i); return { ...r, value: a.coversPeriod || g?.coversPeriod ? p.target : Math.max(a.goalValue ?? 1, g?.goalValue ?? 1) }; });
      // "Passed by client" rows stay on record, listed under the block of their calendar month.
      for (const a of assignments.filter((x) => x.status === "CANCELLED" && !x.cancelLastMinute && Number(dayKeyInTz(x.eventDate).split("-")[1]) === month)) rows.push({ ...row(a, rows.length), estado: "Passed by client", value: 0 });
      for (const g of goalOnly.filter((x) => x.periodId === p.id)) {
        const when = g.dueDate ?? g.closedAt;
        rows.push({ number: rows.length + 1, fecha: when ? formatFecha(dayKeyInTz(when)) : "—", hora: formatHora(g.eventTime), lugar: joinLines(g.venueName, g.venueAddress), item: g.title, estado: g.isGold ? "GOLD" : "Goal", value: g.coversPeriod ? p.target : g.goalValue });
      }
      // Camila's format (Esther, Oct 5 2026): an activity worth k goals is printed k times, on
      // consecutive numbers, each row saying how many goals it is worth and which numbers it takes.
      let next = 1;
      const numbered: AgendaRow[] = [];
      for (const r of rows) {
        const v = Math.max(0, r.value ?? 1);
        if (v === 0) { numbered.push({ ...r, number: next, numberLabel: "—" }); continue; }
        const nums = Array.from({ length: v }, (_, k) => next + k);
        const label = nums.length === 1 ? String(nums[0]) : `${nums.slice(0, -1).join(", ")} y ${nums[nums.length - 1]}`;
        for (const n of nums) numbered.push({ ...r, number: n, numberLabel: String(n), item: v > 1 ? `${r.item}\nVale por ${v} metas (${label})` : r.item });
        next += v;
      }
      return { monthNumber: p.number, monthName, heading: `MES ${p.number} (${monthName})`, rows: numbered };
    })
    // A period with nothing to list is not printed (its number is kept, so MES 8 may follow MES 6).
    .filter((sec) => sec.rows.length > 0);
  // Unplaced (pending review) rows are not printed in a client's doc; they wait in the portal.
  return sections;
}

// ─── Doc inspection helpers ──────────────────────────────

function paragraphText(el: docs_v1.Schema$StructuralElement): string {
  let text = "";
  for (const e of el.paragraph?.elements ?? []) {
    if (e.textRun?.content) text += e.textRun.content;
  }
  return text;
}

/**
 * Leading text of a structural element: the paragraph's own text, or — for a
 * table — the text of its very first cell. The agenda docs that exist today put
 * the "MES N (…)" heading in a full-width first row *inside* the month table,
 * so the anchor has to look at tables too or a regeneration would append a
 * second copy of the agenda instead of replacing the first.
 */
function leadingText(el: docs_v1.Schema$StructuralElement): string {
  if (el.paragraph) return paragraphText(el);
  const firstCell = el.table?.tableRows?.[0]?.tableCells?.[0];
  if (!firstCell) return "";
  return (firstCell.content ?? []).map(paragraphText).join("");
}

/**
 * Start index of the first block (paragraph or table) whose text begins with
 * "MES " (case insensitive, trimmed), or null when the doc has no month
 * sections yet. Everything above it is the header block and is preserved.
 */
export function findFirstMesIndex(body: docs_v1.Schema$Body | undefined): number | null {
  for (const el of body?.content ?? []) {
    if (!el.paragraph && !el.table) continue;
    if (/^mes\s/i.test(leadingText(el).trim())) {
      return el.startIndex ?? null;
    }
  }
  return null;
}

/** Index just past the last character of the body (its final, undeletable newline). */
function bodyEndIndex(body: docs_v1.Schema$Body | undefined): number {
  const content = body?.content ?? [];
  return content.length ? content[content.length - 1].endIndex ?? 1 : 1;
}

/** Table rows whose second cell looks like a date (MM/DD/YY) — i.e. real pautas in the Doc. */
function countDatedRows(body: docs_v1.Schema$Body | undefined): number {
  let n = 0;
  for (const el of body?.content ?? []) {
    for (const row of el.table?.tableRows ?? []) {
      const cells = row.tableCells ?? [];
      const text = (cells[1]?.content ?? []).map((c) => (c.paragraph?.elements ?? []).map((e) => e.textRun?.content ?? "").join("")).join(" ");
      if (/\d{1,2}\/\d{1,2}\/\d{2,4}/.test(text)) n++;
    }
  }
  return n;
}

/** Every table that starts at or after `fromIndex`, in order: its start index and cell start indexes (row by row). */
function tablesFrom(
  body: docs_v1.Schema$Body | undefined,
  fromIndex: number
): { start: number; cells: number[][] }[] {
  return (body?.content ?? [])
    .filter((el) => el.table && (el.startIndex ?? 0) >= fromIndex)
    .map((el) => ({
      start: el.startIndex ?? 0,
      cells: (el.table?.tableRows ?? []).map((row) =>
        (row.tableCells ?? []).map((cell) => cell.content?.[0]?.startIndex ?? 0)
      ),
    }));
}

/**
 * Where the regenerated agenda starts: the first "MES" block, pulled back over the empty
 * paragraph right above it (insertTable always adds its own newline before the table, so
 * keeping that blank line would leave two between the header block and the agenda).
 */
function cutStartIndex(body: docs_v1.Schema$Body | undefined): number | null {
  const mes = findFirstMesIndex(body);
  if (mes === null) return null;
  const content = body?.content ?? [];
  const i = content.findIndex((el) => el.startIndex === mes);
  const prev = i > 0 ? content[i - 1] : undefined;
  if (prev?.paragraph && paragraphText(prev) === "\n" && (prev.startIndex ?? 0) > 1) {
    return prev.startIndex ?? mes;
  }
  return mes;
}

// ─── Result types ────────────────────────────────────────


export type WriteAgendaDocResult =
  | { ok: true; months: number; rows: number }
  | { ok: false; kind: AgendaDocErrorKind; error: string };

function classifyError(err: unknown): { kind: AgendaDocErrorKind; error: string } {
  const e = err as { code?: number | string; message?: string; response?: { status?: number } };
  const status = Number(e?.response?.status ?? e?.code);
  if (status === 403) {
    return {
      kind: "not_shared",
      error: `El documento no está compartido como Editor con ${serviceAccountEmail()}`,
    };
  }
  if (status === 404) {
    return { kind: "not_found", error: "El documento no existe o el link es incorrecto (404)." };
  }
  const message = e?.message ?? String(err);
  if (message === GOOGLE_NOT_CONFIGURED) return { kind: "not_configured", error: message };
  return { kind: "other", error: message };
}

// ─── Writing ─────────────────────────────────────────────

type LayoutRow =
  | { kind: "month"; heading: string }
  | { kind: "header" }
  | { kind: "data"; row: AgendaRow };

/** The single agenda table, row by row: per month a merged month row, the header row, the pautas. */
function layoutRows(sections: AgendaSection[]): LayoutRow[] {
  const rows: LayoutRow[] = [];
  for (const section of sections) {
    rows.push({ kind: "month", heading: section.heading });
    rows.push({ kind: "header" });
    for (const row of section.rows) rows.push({ kind: "data", row });
  }
  return rows;
}

/** Text + style of each cell of a layout row (6 cells; merged month cells stay empty). */
function cellSpecs(row: LayoutRow): Omit<CellFill, "index">[] {
  if (row.kind === "month") {
    return AGENDA_TABLE_HEADER.map((_, col) => ({
      text: col === 0 ? row.heading : "",
      bold: "all" as const,
      white: true,
      align: "CENTER" as const,
    }));
  }
  if (row.kind === "header") {
    return AGENDA_TABLE_HEADER.map((text, col) => ({
      text,
      bold: "all" as const,
      white: true,
      align: "CENTER" as const,
    }));
  }
  const r = row.row;
  return [
    { text: r.numberLabel ?? String(r.number), bold: "all", align: "CENTER" },
    { text: r.fecha, bold: "none", align: "CENTER" },
    { text: r.hora, bold: r.hora === "—" ? "none" : "all", align: "CENTER" },
    { text: r.lugar, bold: "none", align: "CENTER" },
    { text: r.item, bold: "firstLine", align: "CENTER" },
    { text: r.estado, bold: r.estado === "GOLD" ? "all" : "none", gold: r.estado === "GOLD", align: "CENTER" },
  ];
}

/**
 * Regenerates the agenda of a client's doc from the portal, in the agency's template
 * (lib/agenda-doc-style.ts): ONE 6-column table holding every month block.
 *
 * Everything from the first "MES ..." block (paragraph or table) to the end of the body is
 * deleted — the header block above it is preserved — and the whole table is rebuilt with
 * 2 reads + 2 writes (the Docs API write quota is 60/min/user):
 *   1. get                    — find the "MES" anchor, never-destroy guard
 *   2. batchUpdate            — delete old agenda + insertTable(Σ(2 + pautas) rows × 6)
 *   3. get                    — exact cell indexes of the new table
 *   4. batchUpdate            — column widths, cell texts (descending index order), cell/row
 *                               backgrounds + heights, paragraph/text styles (indexes shifted by the
 *                               inserted text), and finally the month-row merges
 *
 * Never throws — failures come back as { ok: false }.
 */
/**
 * PAUSED (Sept 24, 2026): the regenerate-from-portal approach wiped a client Doc that held
 * pautas never imported into the portal. Writes stay disabled until the writer only appends.
 */
export const AGENDA_DOC_WRITES_ENABLED = false; // Esther, Sept 25 2026: the docs are hers; the portal must only append new pautas, never rewrite

export async function writeAgendaDoc(clientId: string, opts: { force?: boolean } = {}): Promise<WriteAgendaDocResult> {
  // `force` is only passed by the reviewed one-off script (scripts/rewrite-agenda-docs-by-period.ts);
  // the button and the nightly cron stay append-only.
  if (!AGENDA_DOC_WRITES_ENABLED && !opts.force) {
    return { ok: false, kind: "other", error: "La sincronización a Google Docs está en pausa mientras se cambia a modo 'solo agregar'. El documento no se modificó." };
  }
  let docs: docs_v1.Docs;
  let documentId: string;
  let sections: AgendaSection[];

  try {
    const client = await db.client.findUnique({
      where: { id: clientId },
      select: { agendaDocUrl: true },
    });
    if (!client) return { ok: false, kind: "not_found", error: "Cliente no encontrado." };
    if (!client.agendaDocUrl) {
      return {
        ok: false,
        kind: "bad_url",
        error: "Este cliente no tiene un Google Doc de agenda configurado.",
      };
    }
    const id = extractDocId(client.agendaDocUrl);
    if (!id) {
      return {
        ok: false,
        kind: "bad_url",
        error: "El link del Google Doc no es válido (se espera https://docs.google.com/document/d/<id>/edit).",
      };
    }
    documentId = id;
    docs = getDocsClient();
    sections = await buildAgendaSections(clientId);
    // Never wipe a doc from an empty portal agenda (e.g. a client whose history was not imported).
    if (sections.length === 0) {
      return { ok: false, kind: "other", error: "El portal no tiene pautas para este cliente; el documento no se modificó." };
    }
  } catch (err) {
    return { ok: false, ...classifyError(err) };
  }

  try {
    // ── 1. Read: where the agenda starts, and the never-destroy guard ──
    const initial = await docs.documents.get({ documentId });
    const body = initial.data.body;
    const end = bodyEndIndex(body) - 1; // the document's final newline cannot be deleted
    const cutIndex = cutStartIndex(body) ?? end;

    // Never destroy information: if the Doc holds more dated rows than the portal knows, refuse.
    const docRows = countDatedRows(body);
    const portalRows = sections.reduce((n, sec) => n + sec.rows.length, 0);
    if (docRows > portalRows && !opts.force) {
      return { ok: false, kind: "other", error: `El Doc tiene ${docRows} pautas y el portal solo ${portalRows}; no se sobrescribe. Importa primero la agenda del Doc al portal.` };
    }

    // ── 2. Write: clear the old agenda and append ONE empty table for every month block ──
    const layout = layoutRows(sections);
    const columns = AGENDA_TABLE_HEADER.length;
    const build: docs_v1.Schema$Request[] = [];
    if (end > cutIndex) {
      build.push({ deleteContentRange: { range: { startIndex: cutIndex, endIndex: end } } });
    }
    build.push({ insertTable: { endOfSegmentLocation: {}, rows: layout.length, columns } });
    await docs.documents.batchUpdate({ documentId, requestBody: { requests: build } });

    // ── 3. Read: exact cell indexes of the table we just appended ──
    const after = await docs.documents.get({ documentId });
    const tables = tablesFrom(after.data.body, cutIndex);
    if (tables.length !== 1 || tables[0].cells.length !== layout.length) {
      return { ok: false, kind: "other", error: `El documento quedó con ${tables.length} tablas de agenda (se esperaba 1 de ${layout.length} filas); revísalo manualmente.` };
    }
    const { start: tableStart, cells } = tables[0];

    // ── 4. Write: fill every cell and apply the template styles ──
    const fills: CellFill[] = [];
    layout.forEach((row, r) => {
      cellSpecs(row).forEach((spec, c) => fills.push({ ...spec, index: cells[r][c] }));
    });
    const { inserts, styles, inserted } = fillCellRequests(fills);
    const firstCell = cells[0][0];
    const lastCell = cells[cells.length - 1][columns - 1];

    const requests: docs_v1.Schema$Request[] = [...columnWidthRequests(tableStart), ...pageFitRequests(after.data, tableStart), ...inserts];
    // Cell backgrounds/borders/padding and row heights address cells by (row, column): unaffected by the inserts.
    const monthRows: number[] = [];
    const dataRows: number[] = [];
    layout.forEach((row, r) => {
      if (row.kind === "month") {
        monthRows.push(r);
        requests.push(cellBlockStyle(tableStart, r, 1, 0, columns, MONTH_ROW_BG));
      } else if (row.kind === "header") {
        requests.push(cellBlockStyle(tableStart, r, 1, 0, columns, HEADER_ROW_BG));
      } else {
        dataRows.push(r);
      }
    });
    // Consecutive data rows share one request per column group.
    for (let i = 0; i < dataRows.length; ) {
      let j = i;
      while (j + 1 < dataRows.length && dataRows[j + 1] === dataRows[j] + 1) j++;
      const span = j - i + 1;
      requests.push(cellBlockStyle(tableStart, dataRows[i], span, 0, 1, NUMBER_CELL_BG));
      requests.push(cellBlockStyle(tableStart, dataRows[i], span, 1, columns - 1, DATA_CELL_BG));
      i = j + 1;
    }
    requests.push(rowHeightStyle(tableStart, monthRows, MONTH_ROW_MIN_HEIGHT_PT));
    if (dataRows.length) requests.push(rowHeightStyle(tableStart, dataRows, DATA_ROW_MIN_HEIGHT_PT));
    // Text: defaults over the whole table, then the per-cell bold/white/left-aligned spans.
    requests.push(...baseTextRequests(firstCell, lastCell + inserted + 1));
    requests.push(...styles);
    // Merges last: they may move text between cells, and every index above was computed before them.
    for (const r of monthRows) requests.push(mergeRowRequest(tableStart, r, columns));
    await docs.documents.batchUpdate({ documentId, requestBody: { requests } });

    await db.client.update({ where: { id: clientId }, data: { agendaDocSyncedAt: new Date() } }).catch(() => undefined);
    return { ok: true, months: sections.length, rows: portalRows };
  } catch (err) {
    return { ok: false, ...classifyError(err) };
  }
}

// ─── Nightly sync ────────────────────────────────────────

export type AgendaDocSyncEntry = {
  clientId: string;
  client: string;
  ok: boolean;
  months?: number;
  rows?: number;
  kind?: AgendaDocErrorKind;
  error?: string;
};

export type AgendaDocSyncReport = {
  attempted: number;
  updated: number;
  failed: number;
  notShared: number;
  results: AgendaDocSyncEntry[];
};

/**
 * Regenerates the agenda doc of every ACTIVE client that has one. Sequential,
 * with a small pause between clients so we stay well inside the Docs API quota.
 * Never throws: a failing client is recorded and the run continues.
 */
export async function syncAllAgendaDocs(opts: { budgetMs?: number } = {}): Promise<AgendaDocSyncReport> {
  const budgetMs = opts.budgetMs ?? 40_000;
  const startedAt = Date.now();
  const report: AgendaDocSyncReport = {
    attempted: 0,
    updated: 0,
    failed: 0,
    notShared: 0,
    results: [],
  };

  let clients: { id: string; name: string }[] = [];
  try {
    clients = await db.client.findMany({
      where: { status: "ACTIVE", agendaDocUrl: { not: null } },
      select: { id: true, name: true },
      // Least recently synced first, so every doc gets its turn across nights.
      orderBy: [{ agendaDocSyncedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
    });
  } catch (err) {
    console.error("syncAllAgendaDocs: could not list clients:", err);
    return report;
  }

  for (const client of clients) {
    if (Date.now() - startedAt > budgetMs) break; // the rest runs tomorrow night
    report.attempted++;
    // Append-only since Sept 25, 2026: the doc is never rewritten, only missing pautas are added.
    let result: WriteAgendaDocResult;
    try {
      const r = await appendNewPautasToDoc(client.id);
      result = r.ok ? { ok: true, months: 0, rows: r.added } : r;
    } catch (err) {
      result = { ok: false, ...classifyError(err) };
    }

    if (result.ok) {
      report.updated++;
      report.results.push({
        clientId: client.id,
        client: client.name,
        ok: true,
        months: result.months,
        rows: result.rows,
      });
    } else {
      report.failed++;
      if (result.kind === "not_shared") report.notShared++;
      report.results.push({
        clientId: client.id,
        client: client.name,
        ok: false,
        kind: result.kind,
        error: result.error,
      });
    }

    if (!result.ok && /quota/i.test(result.error)) break; // Google write quota hit: stop for tonight
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }

  return report;
}
