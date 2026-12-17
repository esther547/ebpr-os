"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/ui/modal";
import { Button, Input, Select, Textarea, FormGroup, FormActions } from "@/components/ui/form-field";
import { Card } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { Plus } from "lucide-react";
import { VoiceNoteField, useVoiceNote } from "@/components/runners/voice-note";
import { MissingAboutHint } from "@/components/clients/missing-about-hint";

const ITEM_TYPES = ["TV", "Podcast", "Red Carpet", "Event", "Interview", "Photoshoot", "Radio", "Digital", "Press", "Award Show"];

interface Props {
  /** Fixed client (client agenda page). Omit to show a client selector (runner schedule). */
  clientId?: string;
  clientStatus?: string;
  runners: { id: string; name: string; role?: string }[];
  deliverables: { id: string; title: string }[];
  /** Clients to choose from when `clientId` is not fixed. "Sin cliente" = agency event. */
  clients?: { id: string; name: string; missingAbout?: boolean }[];
  /** The fixed client has no About for the runner yet. */
  missingAbout?: boolean;
  /** Button label (default "Add Item"). */
  label?: string;
  /** Pre-filled date "yyyy-MM-dd". */
  defaultDate?: string;
  /** Service period the new activity belongs to (when added from inside a Mes card). */
  periodId?: string;
}

/** "+ Add Item" button for the agenda page, with its creation modal. */
export function AgendaAddItemButton({ clientId: fixedClientId, clientStatus = "ACTIVE", runners, deliverables, clients, label = "Add Item", defaultDate, periodId, missingAbout = false }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pickedClient, setPickedClient] = useState("");
  const { toast } = useToast();
  const voice = useVoiceNote();
  const clientId = fixedClientId ?? (pickedClient || null);
  const paused = clientStatus === "PAUSED" || clientStatus === "CHURNED";

  function toInstant(date: string, time: FormDataEntryValue | null): string | undefined {
    if (!time || typeof time !== "string") return undefined;
    const d = new Date(`${date}T${time}`);
    return isNaN(d.getTime()) ? undefined : d.toISOString();
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);

    const form = new FormData(e.currentTarget);
    const eventDate = form.get("eventDate") as string;
    const monthRaw = (form.get("monthNumber") as string) || "";

    const body = {
      periodId: periodId ?? undefined,
      // Blank = the activity goes on the agenda needing a runner.
      runnerId: ((form.get("runnerId") as string) || "").trim() || null,
      deliverableId: (form.get("deliverableId") as string) || undefined,
      eventName: ((form.get("eventName") as string) || "").trim() || undefined,
      eventDate,
      arrivalTime: toInstant(eventDate, form.get("arrivalTime")),
      eventTime: toInstant(eventDate, form.get("eventTime")),
      itemType: (form.get("itemType") as string) || undefined,
      venueName: (form.get("venueName") as string) || undefined,
      venueAddress: (form.get("venueAddress") as string) || undefined,
      location: (form.get("location") as string) || undefined,
      notes: (form.get("notes") as string) || undefined,
      internalNotes: (form.get("internalNotes") as string) || undefined,
      accompanistCount: parseInt((form.get("accompanistCount") as string) || "0", 10) || 0,
      monthNumber: monthRaw ? parseInt(monthRaw, 10) : undefined,
      status: (form.get("status") as string) || "SCHEDULED",
      noGoal: form.get("noGoal") === "on",
      // Other clients going to the same event: one pauta each, linked as one event.
      alsoClientIds: form.getAll("alsoClientIds").map(String).filter((id) => id && id !== clientId),
    };

    try {
      const voiceNoteId = await voice.save();
      // With a client → its agenda (creates the goal too). Without one → agency event on the schedule.
      const res = await fetch(clientId ? `/api/clients/${clientId}/agenda` : "/api/runner-assignments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, voiceNoteId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          title: "Failed to add agenda item",
          description: typeof data.error === "string" ? data.error : undefined,
          variant: "error",
        });
        setLoading(false);
        return;
      }
      setLoading(false);
      router.refresh();
      if (typeof data.warning === "string") toast({ title: `Ojo: ${data.warning}`, variant: "default", duration: 10000 });
      if (data.conflictWarning) {
        toast({
          title: "Scheduling conflict",
          description: `${data.conflictWarning}. The item was saved.`,
          variant: "error",
          duration: 10000,
        });
        return;
      }
      toast({ title: typeof data?.siblings === "number" && data.siblings > 0 ? `Evento agendado para ${data.siblings + 1} clientes` : "Agenda item added", description: Array.isArray(data?.siblingWarnings) && data.siblingWarnings.length ? data.siblingWarnings.join(" · ") : undefined, variant: "success" });
      setOpen(false);
      voice.reset();
    } catch (err) {
      toast({ title: "No se pudo agendar", description: err instanceof Error ? err.message : undefined, variant: "error" });
      setLoading(false);
    }
  }

  return (
    <>
      <Button
        onClick={() => setOpen(true)}
        disabled={paused}
        leftIcon={<Plus className="h-4 w-4" />}
        title={paused ? `Client is ${clientStatus.toLowerCase()} — reactivate it to schedule runners.` : undefined}
      >
        {label}
      </Button>

      <Modal open={open} onOpenChange={(o) => { setOpen(o); if (!o) voice.reset(); }} title={fixedClientId ? "Add Agenda Item" : "Agregar evento al horario"} description={fixedClientId ? "Schedule an appearance and assign a runner" : "Un evento de estos días: de un cliente (queda en su agenda y cuenta como meta) o de la agencia."} size="lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          {!fixedClientId && clients && (
            <FormGroup label="Cliente" htmlFor="ag-client" hint="opcional">
              <Select id="ag-client" value={pickedClient} onChange={(e) => setPickedClient(e.target.value)}>
                <option value="">Sin cliente (evento de la agencia)</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </FormGroup>
          )}
          {clientId && clients && clients.filter((c) => c.id !== clientId).length > 0 && (
            <FormGroup label="También van a este evento" htmlFor="ag-also" hint="opcional" description="Marca los otros clientes que asisten: cada uno queda con su pauta (y su meta), el mismo runner las cubre y los cambios de fecha, hora o lugar se aplican a todos.">
              <div className="max-h-40 overflow-y-auto rounded-md border border-border p-2">
                <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                  {clients.filter((c) => c.id !== clientId).map((c) => (
                    <label key={c.id} className="flex items-center gap-2 text-sm text-ink-secondary"><input type="checkbox" name="alsoClientIds" value={c.id} /> {c.name}</label>
                  ))}
                </div>
              </div>
            </FormGroup>
          )}
          {runners.length === 0 && (
            <Card padding="sm" className="border-amber-200 bg-amber-50/60">
              <p className="text-sm text-amber-800">No active runners found. Add a runner in Settings first.</p>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormGroup label="Item / Appearance" htmlFor="ag-name" required>
              <Input id="ag-name" name="eventName" placeholder="e.g., Despierta América" required autoFocus />
            </FormGroup>
            <FormGroup label="Type" htmlFor="ag-type">
              <Select id="ag-type" name="itemType">
                <option value="">Select type...</option>
                {ITEM_TYPES.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </Select>
            </FormGroup>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <FormGroup label="Date" htmlFor="ag-date" required>
              <Input id="ag-date" name="eventDate" type="date" required defaultValue={defaultDate} />
            </FormGroup>
            <FormGroup label="Arrival (Llegada)" htmlFor="ag-arrival">
              <Input id="ag-arrival" name="arrivalTime" type="time" />
            </FormGroup>
            <FormGroup label="On Air / Start" htmlFor="ag-time">
              <Input id="ag-time" name="eventTime" type="time" />
            </FormGroup>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormGroup label="PR Runner" htmlFor="ag-runner" hint="optional">
              <Select id="ag-runner" name="runnerId">
                <option value="">Leave unassigned (needs a runner)</option>
                {(() => {
              const onlyRunners = runners.filter((r) => !r.role || r.role === "RUNNER");
              const team = runners.filter((r) => r.role && r.role !== "RUNNER");
              return (
                <>
                  <optgroup label="Runners">
                    {onlyRunners.map((r) => (<option key={r.id} value={r.id}>{r.name}</option>))}
                  </optgroup>
                  {team.length > 0 && (
                    <optgroup label="Equipo (acompaña a veces)">
                      {team.map((r) => (<option key={r.id} value={r.id}>{r.name}</option>))}
                    </optgroup>
                  )}
                </>
              );
            })()}
              </Select>
            </FormGroup>
            <FormGroup label="Linked Deliverable" htmlFor="ag-deliverable">
              <Select id="ag-deliverable" name="deliverableId">
                <option value="">None</option>
                {deliverables.map((d) => (
                  <option key={d.id} value={d.id}>{d.title}</option>
                ))}
              </Select>
            </FormGroup>
          </div>

          {clientId && (
            <label className="flex items-start gap-2 text-sm text-ink-secondary">
              <input type="checkbox" name="noGoal" className="mt-0.5 h-4 w-4 rounded border-border-strong accent-ink-primary" />
              <span>
                No cuenta como meta (extra)
                <span className="block text-xs text-ink-muted">Queda en la agenda y con su runner, pero no suma a las metas del cliente ni de los otros clientes que marques.</span>
              </span>
            </label>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormGroup label="Venue" htmlFor="ag-venue">
              <Input id="ag-venue" name="venueName" placeholder="e.g., Telemundo Center" />
            </FormGroup>
            <FormGroup label="Venue Address" htmlFor="ag-address">
              <Input id="ag-address" name="venueAddress" placeholder="Full address..." />
            </FormGroup>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <FormGroup label="City" htmlFor="ag-location">
              <Input id="ag-location" name="location" placeholder="Miami, FL" />
            </FormGroup>
            <FormGroup label="Accompanists" htmlFor="ag-acc">
              <Input id="ag-acc" name="accompanistCount" type="number" min={0} defaultValue={0} />
            </FormGroup>
            <FormGroup label="Month (MES #)" htmlFor="ag-month">
              <Input id="ag-month" name="monthNumber" type="number" min={1} max={24} placeholder="1" />
            </FormGroup>
            <FormGroup label="Status" htmlFor="ag-status">
              <Select id="ag-status" name="status" defaultValue="SCHEDULED">
                <option value="SCHEDULED">Goal</option>
                <option value="CONFIRMED">Confirmed</option>
                <option value="COMPLETED">Done</option>
                <option value="CANCELLED">Cancelled</option>
              </Select>
            </FormGroup>
          </div>

          <FormGroup label="Notas internas · runner y equipo (el cliente NUNCA las ve)" htmlFor="ag-internal-notes">
            <Textarea id="ag-internal-notes" name="internalNotes" rows={2} placeholder="Contactos, teléfonos, logística…" />
          </FormGroup>
          <FormGroup label="Notas para el cliente (salen en su portal y en su agenda)" htmlFor="ag-notes">
            <Textarea id="ag-notes" name="notes" rows={2} placeholder="Link de la publicación, descripción…" />
          </FormGroup>

          <VoiceNoteField note={voice} />
          {clientId && (fixedClientId ? missingAbout : clients?.find((c) => c.id === clientId)?.missingAbout) && <MissingAboutHint clientId={clientId} />}

          <FormActions>
            <Button type="button" variant="secondary" onClick={() => { setOpen(false); voice.reset(); }}>
              Cancel
            </Button>
            <Button type="submit" loading={loading} disabled={runners.length === 0 || voice.recording}>
              Add Item
            </Button>
          </FormActions>
        </form>
      </Modal>
    </>
  );
}
