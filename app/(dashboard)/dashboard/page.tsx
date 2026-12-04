import Link from "next/link";
import { shortName } from "@/lib/short-name";
import { ArrowUpRight, CalendarClock, Gauge, Target, TrendingUp } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { closingBoard, closingShares, personalDue, GOAL_CLOSING, type ClosingRow } from "@/lib/goal-closing";
import { canManageClients } from "@/lib/permissions";
import { PageHeader } from "@/components/layout/header";
import { StatTile } from "@/components/ui/stat-tile";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ClosingEdit } from "@/components/dashboard/closing-edit";
import { dayKeyInTz } from "@/components/runners/miami-time";

export const metadata = { title: "Dashboard — EBPR OS" };
export const dynamic = "force-dynamic";

/**
 * Dashboard (Esther, Nov 16 2026): the year closes on Dec 15. One count — the goals each active client is
 * still owed until that day, as she counted them.
 * Dec 4 2026: November is over, so its pending goals and December's are one number per client again ("merge…
 * para que sea menos confuso"), and the weekly share became a fixed number per strategist until the closing date
 * (lib/goal-closing personalDue). The billing day stays as a note only admins see; it no longer holds goals back.
 * Same day: each client's pending goals are split among those strategists ("divide el total… pero todos tienen que
 * trabajar a todos"): every one has a part of every client; shown per client and per person (closingShares).
 */
export default async function DashboardPage() {
  const user = await requireUser();
  const canEdit = canManageClients(user);
  const now = new Date();

  const clients = await db.client.findMany({
    where: { status: "ACTIVE" },
    select: { id: true, name: true, closingOwed: true, closingOwedDec: true, closingBillKey: true, closingNote: true, closingHold: true },
    orderBy: { name: "asc" },
  });
  const [closing, each] = await Promise.all([closingBoard(clients, now), personalDue()]);
  const shares = await closingShares(closing, each);
  const isAdmin = user.role === "SUPER_ADMIN";
  // A private personal number (Verónica's) is shown only to that person and to Esther.
  const dueOf = (p: (typeof each.people)[number]) => {
    if (!p.due || (p.due.isPrivate && !isAdmin && user.id !== p.id)) return null;
    // With the clients split, what she has left is exactly the sum of her clients listed below.
    const mine = shares.any && !p.due.isPrivate ? shares.byUser.get(p.id) : undefined;
    return mine ? { ...p.due, missing: mine.reduce((n, c) => n + c.remaining, 0) } : p.due;
  };

  const { dueLabel, dueShort, sinceShort } = GOAL_CLOSING;
  const P = GOAL_CLOSING.personal;
  const todayKey = dayKeyInTz(now);
  const weeksLeft = Math.max(1, closing.daysLeft / 7);
  const owing = closing.rows.filter((r) => r.pending > 0);
  const upToDate = closing.rows.filter((r) => r.pending === 0);
  const perPerson = each.shared.people ? Math.round(each.shared.quota / each.shared.people) : 0;
  const sharedNames = each.people.filter((p) => p.due && !p.due.isPrivate).map((p) => shortName(p.name, each.people));
  const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  const dayLabel = (key: string) => `${Number(key.slice(8, 10))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`;
  /** Admins only: the day the client is billed (amber once it has passed and is still there). */
  const billing = (r: ClosingRow) => isAdmin && r.billKey && (
    <span className={r.billKey < todayKey ? "font-medium text-amber-700" : "text-ink-secondary"}>Cobro {dayLabel(r.billKey)}{r.billKey < todayKey ? " · ya pasó: si cobraste, bórrala en el lápiz" : ""}</span>
  );
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const first = (name: string) => shortName(name, shares.sharers);
  /** Admins split a client's pending goals among the strategists in the same pencil. */
  const shareInputs = (r: ClosingRow) => (isAdmin ? shares.sharers.map((p) => ({ userId: p.id, name: first(p.name), remaining: shares.byClient.get(r.id)?.lines.find((l) => l.userId === p.id)?.remaining ?? 0 })) : undefined);
  const edit = (r: ClosingRow) => canEdit && <ClosingEdit clientId={r.id} clientName={r.name} pending={r.pending} closed={r.closed} owed={r.owed} note={r.note} hold={r.hold} dueLabel={dueLabel} billKey={isAdmin ? r.billKey : null} canBill={isAdmin} shares={shareInputs(r)} />;

  const clientRow = (r: ClosingRow, i: number) => {
    const done = Math.min(r.closed, r.owed);
    const pct = r.owed > 0 ? Math.min(100, Math.round((done / r.owed) * 100)) : 0;
    const bill = billing(r);
    const split = shares.byClient.get(r.id);
    return (
      <li key={r.id} className="px-5 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="w-6 shrink-0 text-xs text-ink-muted tabular">{i + 1}</span>
          <Link href={`/clients/${r.id}/deliverables`} className="group inline-flex w-full items-center gap-1 text-sm font-semibold text-ink-primary hover:text-accent2 sm:w-56">
            {r.name}
            <ArrowUpRight className="h-3.5 w-3.5 text-ink-muted group-hover:text-accent2" />
          </Link>
          <div className="min-w-[160px] flex-1">
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-3"><div className="h-full rounded-full bg-emerald-500 transition-all duration-500" style={{ width: `${pct}%` }} /></div>
          </div>
          <span className="ml-auto flex shrink-0 items-center gap-2">
            <span className="text-xs text-ink-muted tabular">{done} de {r.owed} {plural(done, "cerrada", "cerradas")}</span>
            <Badge tone={r.pending === 0 ? "success" : r.pending >= 15 ? "danger" : r.pending >= 8 ? "warning" : "neutral"} size="xs" dot>{r.pending === 0 ? "Completo" : `Faltan ${r.pending}`}</Badge>
            {edit(r)}
          </span>
        </div>
        {(r.note || r.strategists.length > 0 || bill) && (
          <p className="mt-1 pl-10 text-xs text-ink-muted">
            {bill && <>{bill}{r.note || r.strategists.length > 0 ? " · " : ""}</>}
            {r.note}
            {r.note && r.strategists.length > 0 ? " · " : ""}
            {r.strategists.length > 0 && <><span className="text-ink-secondary">Cerradas por:</span>{" "}{r.strategists.map((s, k) => (
              <span key={s.name}>{k > 0 ? " · " : ""}{s.name === "Sin estratega" ? "sin estratega" : shortName(s.name, r.strategists)} <span className="tabular font-medium text-ink-primary">{s.goals}</span></span>
            ))}</>}
          </p>
        )}
        {split && split.lines.length > 0 && (
          <p className="mt-1 pl-10 text-xs text-ink-muted">
            <span className="text-ink-secondary">Les toca:</span>{" "}{split.lines.map((l, k) => (
              <span key={l.userId}>{k > 0 ? " · " : ""}{first(l.name)} <span className="tabular font-medium text-ink-primary">{l.remaining}</span></span>
            ))}
            {split.unassigned > 0 && <span className="text-amber-700"> · {split.unassigned} sin repartir</span>}
          </p>
        )}
      </li>
    );
  };

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`${clients.length} clientes activos · ${GOAL_CLOSING.label}: cerramos el ${dueLabel}.`} />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={`Por cerrar al ${dueShort}`} value={closing.pending} hint={`de ${closing.owed} contadas desde el ${sinceShort} · ${closing.closed} ${plural(closing.closed, "cerrada", "cerradas")} desde entonces · noviembre y diciembre juntos`} icon={<Target />} tone={closing.pending === 0 ? "success" : "neutral"} />
        <StatTile label="Días que quedan" value={closing.daysLeft} hint={`${Math.round(weeksLeft * 10) / 10} semanas hasta el ${dueLabel}`} icon={<CalendarClock />} tone={closing.daysLeft <= 7 ? "warning" : "neutral"} />
        <StatTile label={`Cada estratega, al ${dueShort}`} value={perPerson} hint={shares.any ? `${sharedNames.join(", ")}: cada cliente repartido entre las ${each.shared.people} (${each.shared.quota} metas en total desde el ${P.sinceShort})` : `${sharedNames.join(", ")}: ${perPerson} cada una de aquí al ${dueLabel} (${each.shared.quota} entre las ${each.shared.people}). Ya no es por semana`} icon={<TrendingUp />} tone="neutral" />
        <StatTile label={`Cerradas desde el ${P.sinceShort}`} value={`${each.shared.closed} / ${each.shared.quota}`} hint={`lo que llevan entre las ${each.shared.people} de sus ${each.shared.quota}`} icon={<Gauge />} tone={each.shared.closed >= each.shared.quota ? "success" : "neutral"} />
      </div>

      <div className="mb-6 grid gap-4 lg:grid-cols-2">
        <Card padding="none" className="p-4 sm:p-5">
          <p className="eyebrow">Meta de cada estratega · al {dueLabel}</p>
          <p className="mt-0.5 text-xs text-ink-muted">{shares.any ? <>Todas trabajan a todos los clientes: las metas pendientes de cada cliente están repartidas entre ellas. Debajo de cada una, cuántas le tocan de cada cliente; baja con cada meta que cierra.</> : <>Un número fijo por persona desde el {P.sinceShort}; baja con cada meta que cierra.</>}</p>
          <ul className="mt-3 space-y-2.5">
            {each.people.map((p) => { const d = dueOf(p); const pct = d ? Math.min(100, Math.round((p.closed / Math.max(1, d.quota)) * 100)) : 0; return (
              <li key={p.id} className="text-sm">
                <div className="flex items-center gap-3">
                  <span className="w-28 shrink-0 truncate font-medium">{shortName(p.name, each.people)}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-2">{d && <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />}</div>
                  <span className="w-16 shrink-0 text-right tabular"><span className="font-semibold">{p.closed}</span>{d && <span className="text-xs text-ink-muted"> de {d.quota}</span>}</span>
                </div>
                <p className="mt-0.5 pl-[7.75rem] text-xs text-ink-muted">
                  {d ? (d.missing === 0 ? <span className="text-emerald-700">Cumplió su meta.</span> : <>Le faltan <span className="font-medium text-ink-primary">{d.missing}</span> para el {dueLabel}.</>) : <>{p.closed} {plural(p.closed, "cerrada", "cerradas")} desde el {P.sinceShort}.</>}
                </p>
                {(shares.byUser.get(p.id)?.length ?? 0) > 0 && (
                  <p className="mt-1 pl-[7.75rem] text-xs leading-relaxed text-ink-muted">
                    {shares.byUser.get(p.id)!.map((c, k) => (
                      <span key={c.clientId}>{k > 0 ? " · " : ""}<Link href={`/clients/${c.clientId}/deliverables`} className="hover:text-ink-primary hover:underline">{c.clientName}</Link> <span className="tabular font-medium text-ink-primary">{c.remaining}</span></span>
                    ))}
                  </p>
                )}
              </li>); })}
          </ul>
        </Card>
        <Card padding="none" className="p-4 sm:p-5">
          <p className="eyebrow">Al día, en hold y sin número</p>
          <p className="mt-0.5 text-xs text-ink-muted">Clientes activos que hoy no suman al conteo.</p>
          <div className="mt-3 space-y-3 text-sm">
            <div>
              <p className="text-xs font-medium text-emerald-700">Al día de metas ({upToDate.length})</p>
              {upToDate.length === 0 ? <p className="text-xs text-ink-muted">Ninguno todavía.</p> : (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {upToDate.map((r) => (
                    <span key={r.id} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs text-emerald-900" title={r.note ?? undefined}>
                      <Link href={`/clients/${r.id}/agenda`} className="hover:underline">{r.name}</Link>
                      {edit(r)}
                    </span>
                  ))}
                </div>
              )}
            </div>
            {closing.onHold.length > 0 && (
              <div>
                <p className="text-xs font-medium text-amber-700">En hold · se les debe, pero no suman al conteo ({closing.onHold.length})</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {closing.onHold.map((r) => (
                    <span key={r.id} className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-900" title={r.note ?? undefined}>
                      <Link href={`/clients/${r.id}/agenda`} className="hover:underline">{r.name}</Link>
                      <span className="tabular font-semibold">{r.pending}</span>
                      {edit(r)}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {closing.uncounted.length > 0 && (
              <div>
                <p className="text-xs font-medium text-ink-secondary">Sin número de metas ({closing.uncounted.length})</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {closing.uncounted.map((c) => (
                    <span key={c.id} className="inline-flex items-center gap-1 rounded-lg border border-dashed border-border px-2 py-0.5 text-xs text-ink-secondary">
                      <Link href={`/clients/${c.id}/agenda`} className="hover:underline">{c.name}</Link>
                      {canEdit && <ClosingEdit clientId={c.id} clientName={c.name} pending={null} closed={0} owed={0} note={null} hold={false} dueLabel={dueLabel} />}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Card>
      </div>

      <Card padding="none" className="mb-6">
        <div className="border-b border-border px-5 py-3">
          <p className="eyebrow">Metas que se deben al {dueLabel} · por cliente</p>
          <p className="mt-0.5 text-xs text-ink-muted">Un solo número por cliente: lo que quedó de noviembre y lo de diciembre juntos. Baja solo cuando se cierra una meta nueva. Primero los que más deben.</p>
        </div>
        <ol className="divide-y divide-border">
          {owing.map((r, i) => clientRow(r, i))}
          {owing.length === 0 && <li className="px-5 py-6 text-sm text-ink-muted">{closing.rows.length ? "Todos los clientes están al día." : "Todavía no hay metas cargadas para el cierre."}</li>}
        </ol>
      </Card>
    </>
  );
}
