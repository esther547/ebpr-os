"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plus, Target, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/layout/header";
import { Badge } from "@/components/ui/badge";
import { Button, FormActions, FormGroup, Input, Select, Textarea } from "@/components/ui/form-field";
import { ConfirmModal, Modal } from "@/components/ui/modal";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableWrap, Td, Th } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { apiErrorMessage } from "@/lib/form-helpers";
import { PROSPECT_STAGES, STAGE_LABEL, STAGE_TONE, type Prospect } from "@/lib/prospects-shared";

type Person = { id: string; name: string };

/** Open ones first, the most advanced on top: that is where the work is. */
const ORDER = { TALKING: 0, CONTACTED: 1, WISH: 2, WON: 3, LOST: 4 } as const;
const isOpen = (p: Prospect) => p.stage !== "WON" && p.stage !== "LOST";
const SMALL = "h-8 w-full min-w-[130px] rounded-md border border-border bg-white px-2 text-sm text-ink-primary";

export function ProspectsClient({ prospects, team, meId }: { prospects: Prospect[]; team: Person[]; meId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [who, setWho] = useState("");
  const [form, setForm] = useState<Prospect | "new" | null>(null);
  const [removing, setRemoving] = useState<Prospect | null>(null);
  const [busy, setBusy] = useState(false);

  const mine = prospects.filter((p) => !who || (who === "none" ? !p.finder && !p.closer : p.finder?.id === who || p.closer?.id === who));
  const sorted = [...mine].sort((a, b) => ORDER[a.stage] - ORDER[b.stage] || a.name.localeCompare(b.name, "es"));
  const open = sorted.filter(isOpen);
  const done = sorted.filter((p) => !isOpen(p));
  const openTotal = prospects.filter(isOpen).length;

  async function send(url: string, method: string, body?: unknown): Promise<boolean> {
    setBusy(true);
    try {
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toast({ title: apiErrorMessage(data, "No se pudo guardar"), variant: "error" }); return false; }
      router.refresh();
      return true;
    } catch {
      toast({ title: "No se pudo guardar", variant: "error" });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = (k: string) => String(f.get(k) ?? "").trim();
    const body = { name: v("name"), category: v("category"), contact: v("contact"), notes: v("notes"), stage: v("stage"), finderId: v("finderId") || null, closerId: v("closerId") || null };
    const editing = form !== "new" && form ? form : null;
    if (await send(editing ? `/api/prospects/${editing.id}` : "/api/prospects", editing ? "PATCH" : "POST", body)) {
      toast({ title: editing ? "Prospecto actualizado" : `${body.name} está en la lista`, variant: "success" });
      setForm(null);
    }
  }

  const person = (p: Prospect, field: "finder" | "closer") => {
    const current = p[field];
    return (
      <select aria-label={`${field === "finder" ? "Quién busca a" : "Quién cierra a"} ${p.name}`} className={`${SMALL} ${current ? "" : "border-dashed text-ink-muted"}`} value={current?.id ?? ""} disabled={busy} onChange={(e) => void send(`/api/prospects/${p.id}`, "PATCH", { [`${field}Id`]: e.target.value || null })}>
        <option value="">Sin asignar</option>
        {/* Someone who left the team still shows on what they carried. */}
        {current && !team.some((t) => t.id === current.id) && <option value={current.id}>{current.name}</option>}
        {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
    );
  };

  const table = (rows: Prospect[]) => (
    <TableWrap>
      <Table className="min-w-[860px]">
        <thead>
          <tr><Th>Prospecto</Th><Th>Lo busca</Th><Th>Lo cierra</Th><Th>Estado</Th><Th align="right"><span className="sr-only">Acciones</span></Th></tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <Td className="max-w-[320px]">
                <p className="text-sm font-medium text-ink-primary">{p.name}{p.category && <span className="font-normal text-ink-muted"> · {p.category}</span>}</p>
                {p.contact && <p className="break-words text-xs text-ink-secondary">{p.contact}</p>}
                {p.notes && <p className="line-clamp-2 whitespace-pre-line text-xs text-ink-muted" title={p.notes}>{p.notes}</p>}
              </Td>
              <Td>{person(p, "finder")}</Td>
              <Td>{person(p, "closer")}</Td>
              <Td>
                <div className="flex items-center gap-2">
                  <select aria-label={`Estado de ${p.name}`} className={SMALL} value={p.stage} disabled={busy} onChange={(e) => void send(`/api/prospects/${p.id}`, "PATCH", { stage: e.target.value })}>
                    {PROSPECT_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
                  </select>
                </div>
              </Td>
              <Td align="right">
                <div className="flex justify-end gap-0.5">
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Editar a ${p.name}`} title="Editar" onClick={() => setForm(p)}><Pencil className="h-3.5 w-3.5" /></Button>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label={`Quitar a ${p.name}`} title="Quitar de la lista" onClick={() => setRemoving(p)}><Trash2 className="h-3.5 w-3.5" /></Button>
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
    </TableWrap>
  );

  const editing = form && form !== "new" ? form : null;
  const people = (current?: Person | null) => (
    <>
      <option value="">Sin asignar</option>
      {current && !team.some((t) => t.id === current.id) && <option value={current.id}>{current.name}</option>}
      {team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </>
  );

  return (
    <>
      <PageHeader
        title="Wish list de clientes"
        subtitle={`Prospectos que queremos firmar y quién los busca o los cierra. Solo para estrategas.${openTotal ? ` ${openTotal} abierto${openTotal === 1 ? "" : "s"}.` : ""}`}
        actions={<Button onClick={() => setForm("new")} leftIcon={<Plus className="h-4 w-4" />}>Agregar prospecto</Button>}
      />

      {prospects.length === 0 ? (
        <EmptyState icon={<Target />} title="La lista está vacía" description="Agrega a quién quieres como cliente y quién se ocupa." action={<Button onClick={() => setForm("new")}>Agregar prospecto</Button>} />
      ) : (
        <div className="space-y-6">
          <Select aria-label="Filtrar por persona" value={who} onChange={(e) => setWho(e.target.value)} className="sm:w-64">
            <option value="">Todos los prospectos</option>
            <option value={meId}>Los míos</option>
            <option value="none">Sin nadie a cargo</option>
            {team.filter((t) => t.id !== meId).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </Select>
          {open.length > 0 ? table(open) : <p className="text-sm text-ink-muted">No hay prospectos abiertos con este filtro.</p>}
          {done.length > 0 && (
            <details>
              <summary className="cursor-pointer text-sm font-medium text-ink-secondary">
                Cerrados y descartados <Badge tone={STAGE_TONE.WON} size="xs">{done.filter((p) => p.stage === "WON").length}</Badge> <Badge tone={STAGE_TONE.LOST} size="xs">{done.filter((p) => p.stage === "LOST").length}</Badge>
              </summary>
              <div className="mt-3">{table(done)}</div>
            </details>
          )}
        </div>
      )}

      <Modal open={form !== null} onOpenChange={(o) => !o && setForm(null)} title={editing ? "Editar prospecto" : "Agregar prospecto"} description={editing?.createdBy ? `Lo agregó ${editing.createdBy.name}` : undefined}>
        {form && (
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormGroup label="Nombre" htmlFor="pr-name" required><Input id="pr-name" name="name" required maxLength={120} defaultValue={editing?.name ?? ""} autoFocus /></FormGroup>
              <FormGroup label="Categoría" htmlFor="pr-category" hint="opcional"><Input id="pr-category" name="category" maxLength={80} defaultValue={editing?.category ?? ""} placeholder="Música, influencer, marca…" /></FormGroup>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormGroup label="Lo busca" htmlFor="pr-finder"><Select id="pr-finder" name="finderId" defaultValue={editing?.finder?.id ?? ""}>{people(editing?.finder)}</Select></FormGroup>
              <FormGroup label="Lo cierra" htmlFor="pr-closer"><Select id="pr-closer" name="closerId" defaultValue={editing?.closer?.id ?? ""}>{people(editing?.closer)}</Select></FormGroup>
            </div>
            <FormGroup label="Estado" htmlFor="pr-stage"><Select id="pr-stage" name="stage" defaultValue={editing?.stage ?? "WISH"}>{PROSPECT_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</Select></FormGroup>
            <FormGroup label="Contacto" htmlFor="pr-contact" hint="opcional"><Input id="pr-contact" name="contact" maxLength={300} defaultValue={editing?.contact ?? ""} placeholder="Manager, email, Instagram…" /></FormGroup>
            <FormGroup label="Notas" htmlFor="pr-notes" hint="opcional"><Textarea id="pr-notes" name="notes" rows={3} maxLength={2000} defaultValue={editing?.notes ?? ""} placeholder="Por qué nos interesa, quién lo conoce, próximo paso…" /></FormGroup>
            <FormActions>
              <Button type="button" variant="secondary" onClick={() => setForm(null)}>Cancelar</Button>
              <Button type="submit" loading={busy}>{editing ? "Guardar" : "Agregar"}</Button>
            </FormActions>
          </form>
        )}
      </Modal>

      <ConfirmModal
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={`Quitar a ${removing?.name ?? ""}`}
        description="Se borra de la lista con sus notas y no se puede deshacer. Si solo no se dio, márcalo como «Descartado»."
        confirmLabel="Quitar"
        destructive
        loading={busy}
        onConfirm={async () => { if (removing && (await send(`/api/prospects/${removing.id}`, "DELETE"))) setRemoving(null); }}
      />
    </>
  );
}
