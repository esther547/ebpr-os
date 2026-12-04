"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { Button, FormActions, FormGroup, Input } from "@/components/ui/form-field";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";

type Props = {
  clientId: string;
  clientName: string;
  /** Goals pending today (November's leftovers and December's together); null = client not in the count. */
  pending: number | null;
  /** New goals secured since the count. */
  closed: number;
  /** The client's stored number. */
  owed: number;
  note: string | null;
  hold: boolean;
  dueLabel: string;
  /** Admins only: the day the client is billed (yyyy-MM-dd). A note for Esther; it does not change the count. */
  billKey?: string | null;
  canBill?: boolean;
};

/** Dashboard: correct how many goals a client still owes for the year-end count (or take it out of the count). */
export function ClosingEdit({ clientId, clientName, pending, closed, owed, note, hold, dueLabel, billKey = null, canBill = false }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(pending === null ? "" : String(pending));
  const [bill, setBill] = useState(billKey ?? "");
  const [draft, setDraft] = useState(note ?? "");
  const [onHold, setOnHold] = useState(hold);
  const [saving, setSaving] = useState(false);

  async function save(remove = false) {
    const n = Number(value);
    if (!remove && (value.trim() === "" || !Number.isInteger(n) || n < 0)) { toast({ title: "Escribe un número de metas (0 si está al día)", variant: "error" }); return; }
    // Stored as of the count date: what is pending today plus what was already secured since then. One number
    // per client (Dec 4 2026): the December part is always cleared.
    const total = n > 0 ? n + closed : pending === 0 ? Math.min(closed, owed) : closed;
    setSaving(true);
    try {
      const res = await fetch(`/api/clients/${clientId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(remove ? { closingOwed: null, closingOwedDec: null, closingNote: null, closingHold: false, ...(canBill ? { closingBillKey: null } : {}) } : { closingOwed: total, closingOwedDec: null, closingNote: draft.trim() || null, closingHold: onHold, ...(canBill ? { closingBillKey: bill || null } : {}) }),
      });
      if (!res.ok) throw new Error();
      toast({ title: remove ? `${clientName}: fuera del conteo` : `${clientName}: ${n} meta${n === 1 ? "" : "s"} pendiente${n === 1 ? "" : "s"}`, variant: "success" });
      setOpen(false);
      router.refresh();
    } catch {
      toast({ title: "No se pudo guardar", variant: "error" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={`Editar metas pendientes de ${clientName}`} aria-label={`Editar metas pendientes de ${clientName}`} className="inline-flex h-6 w-6 items-center justify-center rounded-md text-ink-muted hover:bg-surface-2 hover:text-ink-primary">
        <Pencil className="h-3.5 w-3.5" />
      </button>
      <Modal open={open} onOpenChange={setOpen} title={`${clientName}: metas al ${dueLabel}`} description="Cuántas metas le faltan hoy. Baja sola cada vez que se cierra una meta nueva." size="sm">
        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-4">
          <FormGroup label="Metas pendientes hoy" htmlFor="ce-n" description="Lo que quedó de noviembre y lo de diciembre, en un solo número. 0 = está al día.">
            <Input id="ce-n" type="number" min={0} max={200} value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
          </FormGroup>
          {canBill && (
            <FormGroup label="Fecha de cobro" htmlFor="ce-bill" description="Solo tú la ves. Es un recordatorio: no cambia el conteo. Bórrala cuando cobres.">
              <div className="flex items-center gap-2">
                <Input id="ce-bill" type="date" value={bill} onChange={(e) => setBill(e.target.value)} />
                {bill && <Button type="button" variant="secondary" onClick={() => setBill("")}>Ya cobré</Button>}
              </div>
            </FormGroup>
          )}
          <FormGroup label="Nota" htmlFor="ce-note" description="Opcional.">
            <Input id="ce-note" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="p. ej. Si desea continuar debe renovar" maxLength={200} />
          </FormGroup>
          <label className="flex items-start gap-2 text-sm text-ink-secondary">
            <input type="checkbox" checked={onHold} onChange={(e) => setOnHold(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-border" />
            <span>Cliente en hold <span className="text-ink-muted">(se le deben, pero no suman a lo que hay que cerrar ahora)</span></span>
          </label>
          <FormActions>
            {pending !== null && <Button type="button" variant="ghost" onClick={() => void save(true)} disabled={saving}>Sacar del conteo</Button>}
            <Button type="button" variant="secondary" onClick={() => setOpen(false)} disabled={saving}>Cancelar</Button>
            <Button type="submit" loading={saving}>Guardar</Button>
          </FormActions>
        </form>
      </Modal>
    </>
  );
}
