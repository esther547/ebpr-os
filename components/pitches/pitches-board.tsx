"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, ChevronRight, History, Mic, Pencil, Plus, Search, Send, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/layout/header";
import { Button, Input, Select } from "@/components/ui/form-field";
import { EmptyState } from "@/components/ui/empty-state";
import { ConfirmModal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import { apiErrorMessage } from "@/lib/form-helpers";
import { shortName } from "@/lib/short-name";
import { OVERLAP_DAYS, PITCH_STATUSES, PITCH_STATUS_LABELS, dayText, isOpenStatus, nameKey, pitchTarget, sameOutlet, type PitchRow } from "@/lib/press-pitches-shared";
import { PitchHistoryModal } from "./pitch-history";
import { PitchModal } from "./pitch-modal";
import { VoicePitchModal } from "./voice-pitch";

type Option = { id: string; name: string };
type Props = { initialPitches: PitchRow[]; clients: Option[]; publicists: Option[]; currentUserId: string; isAdmin: boolean; /** Inside a client's profile: only that client. */ client?: Option };

const miamiDay = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
const isDue = (p: PitchRow) => !!p.followUpAt && isOpenStatus(p.status) && p.followUpAt.slice(0, 10) <= miamiDay();
const COLS = "lg:grid-cols-[1.2fr_1.2fr_0.7fr_0.8fr_1.5fr_1.6fr_1.2fr_auto]";

export function PitchesBoard({ initialPitches, clients, publicists, currentUserId, isAdmin, client }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [pitches, setPitches] = useState(initialPitches);
  useEffect(() => setPitches(initialPitches), [initialPitches]);
  const [q, setQ] = useState("");
  const [who, setWho] = useState("");
  const [outletF, setOutletF] = useState("");
  const [statusF, setStatusF] = useState("");
  const [when, setWhen] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const [talking, setTalking] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [editing, setEditing] = useState<PitchRow | null>(null);
  const [history, setHistory] = useState<PitchRow | null>(null);
  const [removing, setRemoving] = useState<PitchRow | null>(null);

  // Coming back to the tab shows what the rest of the team registered meanwhile.
  useEffect(() => {
    const onShow = () => { if (document.visibilityState === "visible") router.refresh(); };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [router]);

  const outlets = useMemo(() => {
    const by = new Map<string, string>();
    for (const p of pitches) if (p.outlet && !by.has(nameKey(p.outlet))) by.set(nameKey(p.outlet), p.outlet);
    return [...by.values()].sort((a, b) => a.localeCompare(b, "es"));
  }, [pitches]);
  const range: [string, string] = when === "custom" ? [from, to] : when === "month" ? [`${miamiDay().slice(0, 7)}-01`, ""] : when ? [miamiDay(-Number(when)), ""] : ["", ""];
  const filtering = !!(q.trim() || who || outletF || statusF || range[0] || range[1]);
  const needle = nameKey(q);
  const visible = pitches.filter((p) => {
    const d = p.pitchedAt.slice(0, 10);
    return (!who || p.pitchedBy.id === who) && (!outletF || nameKey(p.outlet) === nameKey(outletF)) && (!range[0] || d >= range[0]) && (!range[1] || d <= range[1])
      && (!statusF || (statusF === "DUE" ? isDue(p) : p.status === statusF))
      && (!needle || [p.contactName, p.outlet, p.client.name, p.pitchedBy.name, p.subject, p.lastUpdate, p.nextAction, p.notes].some((v) => nameKey(v).includes(needle)));
  });
  const groups = useMemo(() => {
    const by = new Map<string, { client: Option; rows: PitchRow[] }>();
    for (const p of visible) { const g = by.get(p.client.id) ?? { client: p.client, rows: [] }; g.rows.push(p); by.set(p.client.id, g); }
    for (const g of by.values()) g.rows.sort((a, b) => Number(isDue(b)) - Number(isDue(a)) || Number(isOpenStatus(b.status)) - Number(isOpenStatus(a.status)) || b.pitchedAt.localeCompare(a.pitchedAt));
    return [...by.values()].sort((a, b) => a.client.name.localeCompare(b.client.name, "es"));
  }, [visible]);

  const put = (row: PitchRow) => {
    setPitches((prev) => {
      const rest = prev.filter((x) => x.id !== row.id);
      if (client && row.client.id !== client.id) return rest;
      return rest.length === prev.length ? [row, ...prev] : prev.map((x) => (x.id === row.id ? row : x));
    });
    router.refresh();
  };
  const drop = (id: string) => { setPitches((prev) => prev.filter((x) => x.id !== id)); router.refresh(); };

  async function setStatus(p: PitchRow, status: string) {
    const res = await fetch(`/api/press-pitches/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res || !res.ok) { toast({ title: "No se pudo guardar", description: res ? apiErrorMessage(data, "Error") : "Sin conexión", variant: "error" }); return; }
    put(data.data);
  }
  async function remove(p: PitchRow) {
    const res = await fetch(`/api/press-pitches/${p.id}`, { method: "DELETE" }).catch(() => null);
    const data = await res?.json().catch(() => null);
    if (!res || !res.ok) { toast({ title: "No se pudo borrar", description: res ? apiErrorMessage(data, "Error") : "Sin conexión", variant: "error" }); return; }
    drop(p.id); setRemoving(null);
  }

  const since = Date.now() - OVERLAP_DAYS * 86_400_000;
  /** Another teammate on the same outlet for this client, or on the same person for any client. */
  const crossed = (p: PitchRow) => pitches.filter((o) => o.id !== p.id && o.pitchedBy.id !== p.pitchedBy.id && isOpenStatus(p.status) && (
    (o.client.id === p.client.id && isOpenStatus(o.status) && sameOutlet(o.outlet, p.outlet))
    || (new Date(o.pitchedAt).getTime() >= since && ((!!p.journalistId && o.journalistId === p.journalistId) || (nameKey(p.contactName).includes(" ") && nameKey(o.contactName) === nameKey(p.contactName))))));

  const list = (rows: PitchRow[]) => (
    <div className="overflow-hidden rounded-2xl border border-border bg-white shadow-card">
      <div className={`hidden gap-4 border-b border-border px-4 py-2 text-xs font-medium text-ink-muted lg:grid ${COLS}`}>
        <span>Medio / contacto</span><span>Propuesta</span><span>Responsable</span><span>Fecha del pitch</span><span>Estatus</span><span>Última actualización</span><span>Próximo seguimiento</span><span className="w-[84px]" />
      </div>
      <ul className="divide-y divide-border">
        {rows.map((p) => {
          const others = crossed(p);
          const due = isDue(p);
          return (
            <li key={p.id} className={`grid gap-x-4 gap-y-2 px-4 py-3 text-sm lg:items-start ${COLS}`}>
              <div className="min-w-0"><p className="font-medium text-ink-primary">{p.outlet ?? p.contactName}</p>{p.outlet && p.contactName && <p className="text-xs text-ink-muted">{p.contactName}</p>}{others.length > 0 && <p className="mt-1 text-xs text-red-700">⚠ también {others.slice(0, 3).map((o) => `${shortName(o.pitchedBy.name, publicists)}${o.client.id === p.client.id ? "" : ` (${o.client.name})`}`).join(", ")}</p>}</div>
              <div className="min-w-0 text-ink-secondary">{p.subject ?? <span className="text-ink-muted">—</span>}{p.notes && <p className="line-clamp-2 text-xs text-ink-muted" title={p.notes}>{p.notes}</p>}</div>
              <div className="text-ink-secondary"><span className="text-xs text-ink-muted lg:hidden">Responsable: </span>{shortName(p.pitchedBy.name, publicists)}</div>
              <div className="text-xs text-ink-secondary lg:pt-0.5"><span className="text-ink-muted lg:hidden">Fecha del pitch: </span>{p.status === "TO_CONTACT" ? "Sin contactar" : dayText(p.pitchedAt)}</div>
              <div><Select aria-label={`Estatus de ${pitchTarget(p)}`} value={p.status} onChange={(e) => void setStatus(p, e.target.value)} className="h-8 w-full max-w-[220px] text-xs">{PITCH_STATUSES.map((s) => <option key={s} value={s}>{PITCH_STATUS_LABELS[s]}</option>)}</Select></div>
              <div className="min-w-0 text-ink-secondary">{p.lastUpdate ? <><p className="line-clamp-3" title={p.lastUpdate}>{p.lastUpdate}</p>{p.lastUpdateAt && <p className="text-xs text-ink-muted">{new Date(p.lastUpdateAt).toLocaleDateString("es-MX", { day: "numeric", month: "short", timeZone: "America/New_York" })}</p>}</> : <span className="hidden text-ink-muted lg:inline">—</span>}</div>
              <div className={due ? "text-amber-700" : "text-ink-secondary"}>{p.followUpAt || p.nextAction ? <><p className={due ? "font-semibold" : ""}><span className="text-xs font-normal text-ink-muted lg:hidden">Seguimiento: </span>{dayText(p.followUpAt)}</p>{p.nextAction && <p className="text-xs">{p.nextAction}</p>}</> : <span className="hidden text-ink-muted lg:inline">—</span>}</div>
              <div className="flex w-[84px] gap-0.5">
                <Button size="icon-sm" variant="ghost" aria-label="Historial" title="Historial" onClick={() => setHistory(p)}><History className="h-4 w-4" /></Button>
                <Button size="icon-sm" variant="ghost" aria-label="Editar" title="Editar" onClick={() => setEditing(p)}><Pencil className="h-4 w-4" /></Button>
                {(isAdmin || p.pitchedBy.id === currentUserId) && <Button size="icon-sm" variant="ghost" aria-label="Borrar" title="Borrar" onClick={() => setRemoving(p)}><Trash2 className="h-4 w-4" /></Button>}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );

  const actions = (
    <>
      <Button variant="secondary" leftIcon={<Plus className="h-4 w-4" />} onClick={() => setShowCreate(true)}>Escribir</Button>
      <Button leftIcon={<Mic className="h-4 w-4" />} onClick={() => setTalking(true)}>Nota de voz</Button>
    </>
  );
  const filters = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[200px] flex-1"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" /><Input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" placeholder={client ? "Medio, contacto, propuesta…" : "Cliente, medio, contacto, propuesta…"} className="h-9 pl-9 text-sm" /></div>
      <Select value={who} onChange={(e) => setWho(e.target.value)} className="h-9 w-auto text-sm" aria-label="Responsable"><option value="">Responsable&nbsp;&nbsp;</option>{publicists.map((m) => <option key={m.id} value={m.id}>{shortName(m.name, publicists)}</option>)}</Select>
      <Select value={outletF} onChange={(e) => setOutletF(e.target.value)} className="h-9 w-auto max-w-[200px] text-sm" aria-label="Medio"><option value="">Medio</option>{outlets.map((o) => <option key={o} value={o}>{o}</option>)}</Select>
      <Select value={statusF} onChange={(e) => setStatusF(e.target.value)} className="h-9 w-auto text-sm" aria-label="Estatus"><option value="">Estatus</option><option value="DUE">Seguimiento para hoy o vencido</option>{PITCH_STATUSES.map((s) => <option key={s} value={s}>{PITCH_STATUS_LABELS[s]}</option>)}</Select>
      <Select value={when} onChange={(e) => setWhen(e.target.value)} className="h-9 w-auto text-sm" aria-label="Fecha"><option value="">Fecha</option><option value="7">Últimos 7 días</option><option value="30">Últimos 30 días</option><option value="month">Este mes</option><option value="custom">Elegir fechas…</option></Select>
      {when === "custom" && <><Input type="date" aria-label="Desde" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-auto text-sm" /><Input type="date" aria-label="Hasta" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-auto text-sm" /></>}
      {filtering && <Button size="sm" variant="ghost" onClick={() => { setQ(""); setWho(""); setOutletF(""); setStatusF(""); setWhen(""); setFrom(""); setTo(""); }}>Quitar filtros</Button>}
    </div>
  );
  const open = pitches.filter((p) => isOpenStatus(p.status)).length;
  const due = pitches.filter(isDue).length;

  return (
    <>
      {client ? (
        <div className="mb-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm text-ink-secondary">{summary(pitches.length, open, due)}</p><div className="flex gap-2">{actions}</div></div>
          {pitches.length > 0 && filters}
        </div>
      ) : (
        <PageHeader eyebrow="Prensa" title="Pitches de prensa" subtitle={`Por cliente. ${summary(pitches.length, open, due)}`} actions={actions}>{filters}</PageHeader>
      )}

      {visible.length === 0 ? (
        <EmptyState icon={<Send />} title={pitches.length === 0 ? (client ? `Todavía no hay pitches de ${client.name}` : "Todavía no hay pitches registrados") : "Nada coincide con los filtros"} description={pitches.length === 0 ? "Graba una nota de voz: a qué medio contactaste, qué respondió y cuándo le das seguimiento." : undefined} action={pitches.length === 0 ? <Button leftIcon={<Mic className="h-4 w-4" />} onClick={() => setTalking(true)}>Nota de voz</Button> : undefined} />
      ) : client ? list(groups.flatMap((g) => g.rows)) : (
        <div className="space-y-5">
          {groups.map((g) => {
            const shown = toggled[g.client.id] ?? (filtering || visible.length <= 40);
            const late = g.rows.filter(isDue).length;
            return (
              <section key={g.client.id}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <button type="button" aria-expanded={shown} onClick={() => setToggled((t) => ({ ...t, [g.client.id]: !shown }))} className="flex items-center gap-1.5 text-left text-base font-semibold text-ink-primary">{shown ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}{g.client.name}</button>
                  <span className="text-xs text-ink-muted">{g.rows.length} pitch{g.rows.length === 1 ? "" : "es"}{late ? <span className="font-medium text-amber-700"> · {late} por dar seguimiento</span> : null}</span>
                  <Link href={`/clients/${g.client.id}/press`} className="ml-auto text-xs font-medium text-ink-secondary underline-offset-2 hover:underline">Ver en su perfil</Link>
                </div>
                {shown && list(g.rows)}
              </section>
            );
          })}
        </div>
      )}

      <VoicePitchModal open={talking} onOpenChange={setTalking} client={client} clients={clients} onSaved={put} onRemoved={drop} onEdit={setEditing} />
      <PitchModal open={showCreate || !!editing} onOpenChange={(o) => { if (!o) { setShowCreate(false); setEditing(null); } }} pitch={editing} client={client} clients={clients} publicists={publicists} currentUserId={currentUserId} onSaved={(row) => { put(row); setShowCreate(false); setEditing(null); }} />
      <PitchHistoryModal pitch={history} onClose={() => setHistory(null)} />
      <ConfirmModal open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title="Borrar pitch" description={removing ? `Se borra ${pitchTarget(removing)} para ${removing.client.name}, con todo su historial.` : ""} confirmLabel="Borrar" destructive onConfirm={async () => { if (removing) await remove(removing); }} />
    </>
  );
}

function summary(total: number, open: number, due: number) {
  return [`${total} pitch${total === 1 ? "" : "es"}`, `${open} abierto${open === 1 ? "" : "s"}`, due ? `${due} por dar seguimiento` : null].filter(Boolean).join(" · ");
}
