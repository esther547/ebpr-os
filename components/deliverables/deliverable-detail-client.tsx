"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatDate, DELIVERABLE_STATUS_LABELS, DELIVERABLE_TYPE_LABELS } from "@/lib/utils";
import { Button, Input, Select, Textarea, FormGroup, FormActions } from "@/components/ui/form-field";
import { Modal, ConfirmModal } from "@/components/ui/modal";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, humanize, statusTone } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/layout/header";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuDots,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { VoiceNoteField, useVoiceNote } from "@/components/runners/voice-note";
import { useToast } from "@/components/ui/toast";
import { UserPlus, MapPin, Clock, MessageSquare, Trash2 } from "lucide-react";
import { CloseGoalModal, type CloseGoalValues } from "./close-goal-modal";

/** "23 sept 2026" in Miami time (same output on server and browser). */
const closedDateFormatter = new Intl.DateTimeFormat("es", {
  timeZone: "America/New_York",
  day: "numeric",
  month: "short",
  year: "numeric",
});

type RunnerAssignment = {
  id: string;
  eventName: string;
  eventDate: string | Date;
  arrivalTime: string | Date | null;
  eventTime: string | Date | null;
  venueName: string | null;
  venueAddress: string | null;
  location: string | null;
  status: string;
  notes: string | null;
  runner: { id: string; name: string } | null;
};

type Deliverable = {
  id: string;
  title: string;
  type: string;
  status: string;
  notes: string | null;
  outcome: string | null;
  dueDate: string | Date | null;
  eventTime?: string | Date | null;
  venueName?: string | null;
  venueAddress?: string | null;
  needsRunner?: boolean;
  completedAt: string | Date | null;
  month: number;
  year: number;
  isClientVisible: boolean;
  clientId: string;
  client: { id: string; name: string };
  assigneeId?: string | null;
  assignee: { id: string; name: string; avatar: string | null } | null;
  closedBy?: { id: string; name: string } | null;
  campaign: { id: string; name: string } | null;
  comments: { id: string; content: string; createdAt: string | Date; user: { name: string } }[];
  runnerAssignment: RunnerAssignment | null;
};

const STATUSES = ["IDEA", "OUTREACH", "CONFIRMED", "IN_PROGRESS", "COMPLETED", "CANCELLED"];

type FormBody = Record<string, string | boolean | null>;

/** Why the "who closed this goal" modal is open. */
type ClosePrompt =
  | { mode: "quick" }
  | { mode: "form"; body: FormBody }
  | { mode: "change" };

interface Props {
  deliverable: Deliverable;
  /** Active SUPER_ADMIN + STRATEGIST users (assignee options and possible closers). */
  teamMembers: { id: string; name: string }[];
  runners: { id: string; name: string }[];
  currentUserId: string;
  reportMonths?: { month: number; year: number; label: string }[];
}

export function DeliverableDetailClient({ deliverable, teamMembers, runners, currentUserId, reportMonths = [] }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [showAssignRunner, setShowAssignRunner] = useState(false);
  const [showAddNote, setShowAddNote] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [statusBusy, setStatusBusy] = useState<string | null>(null);
  const [notePosting, setNotePosting] = useState(false);
  const [closePrompt, setClosePrompt] = useState<ClosePrompt | null>(null);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();

    const form = new FormData(e.currentTarget);
    const body: FormBody = {
      title: form.get("title") as string,
      type: form.get("type") as string,
      status: form.get("status") as string,
      assigneeId: (form.get("assigneeId") as string) || null,
      notes: (form.get("notes") as string) || null,
      outcome: (form.get("outcome") as string) || null,
      dueDate: (form.get("dueDate") as string) || null,
      isClientVisible: form.get("isClientVisible") === "true",
      eventTime: (form.get("eventTime") as string) || null,
      venueName: (form.get("venueName") as string) || null,
      venueAddress: (form.get("venueAddress") as string) || null,
      needsRunner: form.get("needsRunner") === "on",
    };

    // Closing the goal from the form: ask which strategist closed it first.
    if (body.status === "COMPLETED" && deliverable.status !== "COMPLETED") {
      setClosePrompt({ mode: "form", body });
      return;
    }
    await saveForm(body);
  }

  /** PUT the edit form. Returns true when saved. */
  async function saveForm(body: FormBody): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch(`/api/deliverables/${deliverable.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast({
          title: "Failed to update",
          description: typeof data.error === "string" ? data.error : undefined,
          variant: "error",
        });
        setSaving(false);
        return false;
      }

      const saved = await res.json().catch(() => ({}));
      setSaving(false);
      toast({ title: "Changes saved", variant: "success" });
      if (typeof saved.warning === "string") toast({ title: `Ojo: ${saved.warning}`, variant: "default", duration: 10000 });
      router.refresh();
      // Confirmed without a runner: open the assignment prompt right away.
      if (body.status === "CONFIRMED" && deliverable.status !== "CONFIRMED" && !deliverable.runnerAssignment) {
        setShowAssignRunner(true);
      }
      return true;
    } catch {
      toast({ title: "Network error", description: "Could not reach the server", variant: "error" });
      setSaving(false);
      return false;
    }
  }

  /** Close-goal modal confirmed from the form: save every field plus the closer. */
  async function confirmFormClose(values: CloseGoalValues): Promise<boolean> {
    if (closePrompt?.mode !== "form") return false;
    return saveForm({ ...closePrompt.body, closedById: values.closedById, outcome: values.outcome || null });
  }

  async function quickStatus(status: string) {
    // Closing the goal: ask which strategist closed it (the modal saves it).
    if (status === "COMPLETED" && deliverable.status !== "COMPLETED") {
      setClosePrompt({ mode: "quick" });
      return;
    }
    setStatusBusy(status);
    try {
      // Dedicated status endpoint: logs the transition and notifies the team.
      const res = await fetch(`/api/deliverables/${deliverable.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast({
          title: "Could not change status",
          description: typeof data.error === "string" ? data.error : undefined,
          variant: "error",
        });
        return;
      }
      toast({
        title: `Moved to ${DELIVERABLE_STATUS_LABELS[status as keyof typeof DELIVERABLE_STATUS_LABELS] || status}`,
        variant: "success",
      });
      router.refresh();
      if (status === "CONFIRMED" && !deliverable.runnerAssignment) {
        setShowAssignRunner(true);
      }
    } catch {
      toast({ title: "Network error", description: "Could not reach the server", variant: "error" });
    } finally {
      setStatusBusy(null);
    }
  }

  async function addComment(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const content = form.get("content") as string;
    if (!content.trim()) return;
    setNotePosting(true);

    try {
      const res = await fetch(`/api/deliverables/${deliverable.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast({
          title: "Could not add note",
          description: typeof data.error === "string" ? data.error : undefined,
          variant: "error",
        });
        setNotePosting(false);
        return;
      }
      setShowAddNote(false);
      setNotePosting(false);
      toast({ title: "Note added", variant: "success" });
      router.refresh();
    } catch {
      toast({ title: "Network error", description: "Could not reach the server", variant: "error" });
      setNotePosting(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);
    try {
      const res = await fetch(`/api/deliverables/${deliverable.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast({
          title: "Could not delete deliverable",
          description: typeof data.error === "string" ? data.error : undefined,
          variant: "error",
        });
        setShowDelete(false);
        return;
      }
      router.push(`/clients/${deliverable.clientId}/deliverables`);
      router.refresh();
    } catch {
      toast({ title: "Network error", description: "Could not reach the server", variant: "error" });
      setShowDelete(false);
    } finally {
      setDeleting(false);
    }
  }

  const isConfirmedOrLater = ["CONFIRMED", "IN_PROGRESS", "COMPLETED"].includes(deliverable.status);
  const needsRunner = isConfirmedOrLater && !deliverable.runnerAssignment;

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "Clients", href: "/clients" },
          { label: deliverable.client.name, href: `/clients/${deliverable.clientId}` },
          { label: "Deliverables", href: `/clients/${deliverable.clientId}/deliverables` },
        ]}
        eyebrow={
          DELIVERABLE_TYPE_LABELS[deliverable.type as keyof typeof DELIVERABLE_TYPE_LABELS] ||
          deliverable.type
        }
        title={deliverable.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <Badge tone={statusTone(deliverable.status)} dot>
              {DELIVERABLE_STATUS_LABELS[deliverable.status as keyof typeof DELIVERABLE_STATUS_LABELS] ||
                deliverable.status}
            </Badge>
            {deliverable.dueDate && <span>Due {formatDate(deliverable.dueDate)}</span>}
          </span>
        }
        actions={
          <DropdownMenu>
            <DropdownMenuDots label="Deliverable actions" />
            <DropdownMenuContent>
              <DropdownMenuItem destructive icon={<Trash2 />} onSelect={() => setShowDelete(true)}>
                Delete deliverable
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Edit form */}
        <div className="space-y-6 lg:col-span-2">
          <Card padding="lg">
            <CardHeader title="Details" description="Everything about this deliverable" />
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormGroup label="Title" htmlFor="d-title" required>
                  <Input id="d-title" name="title" defaultValue={deliverable.title} required />
                </FormGroup>
                <FormGroup label="Type" htmlFor="d-type" required>
                  <Select id="d-type" name="type" defaultValue={deliverable.type} required>
                    <option value="PRESS_PLACEMENT">Press Placement</option>
                    <option value="INTERVIEW">Interview</option>
                    <option value="INFLUENCER_COLLAB">Influencer Collab</option>
                    <option value="EVENT_APPEARANCE">Event Appearance</option>
                    <option value="BRAND_OPPORTUNITY">Brand Opportunity</option>
                    <option value="INTRODUCTION">Introduction</option>
                    <option value="SOCIAL_MEDIA">Social Media</option>
                    <option value="PRESS_RELEASE">Press Release</option>
                    <option value="OTHER">Other</option>
                  </Select>
                </FormGroup>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FormGroup label="Status" htmlFor="d-status">
                  <Select id="d-status" name="status" defaultValue={deliverable.status}>
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {DELIVERABLE_STATUS_LABELS[s as keyof typeof DELIVERABLE_STATUS_LABELS] || s}
                      </option>
                    ))}
                  </Select>
                </FormGroup>
                <FormGroup label="Strategist" htmlFor="d-assignee">
                  <Select id="d-assignee" name="assigneeId" defaultValue={deliverable.assignee?.id || ""}>
                    <option value="">Unassigned</option>
                    {teamMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </Select>
                </FormGroup>
                <FormGroup label="Due Date" htmlFor="d-due">
                  <Input
                    id="d-due"
                    name="dueDate"
                    type="date"
                    defaultValue={
                      deliverable.dueDate ? new Date(deliverable.dueDate).toISOString().split("T")[0] : ""
                    }
                  />
                </FormGroup>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <FormGroup label="Hora" htmlFor="d-time" hint="pauta">
                  <Input
                    id="d-time"
                    name="eventTime"
                    type="time"
                    defaultValue={
                      deliverable.eventTime
                        ? new Date(deliverable.eventTime).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "America/New_York" })
                        : ""
                    }
                  />
                </FormGroup>
                <FormGroup label="Lugar" htmlFor="d-venue" className="sm:col-span-2">
                  <Input id="d-venue" name="venueName" defaultValue={deliverable.venueName ?? ""} placeholder="Telemundo Center, Zoom, Casa D…" />
                </FormGroup>
              </div>
              <FormGroup label="Dirección" htmlFor="d-address">
                <Input id="d-address" name="venueAddress" defaultValue={deliverable.venueAddress ?? ""} />
              </FormGroup>
              <label className="flex items-center gap-2 text-sm text-ink-primary">
                <input type="checkbox" name="needsRunner" defaultChecked={deliverable.needsRunner ?? true} className="h-4 w-4 rounded border-border accent-accent2" />
                Requiere runner (al confirmar se crea la pauta y se asigna un runner)
              </label>

              <FormGroup label="Notes" htmlFor="d-notes">
                <Textarea id="d-notes" name="notes" rows={3} defaultValue={deliverable.notes || ""} placeholder="Internal notes..." />
              </FormGroup>

              <FormGroup label="Outcome / Win" htmlFor="d-outcome">
                <Textarea
                  id="d-outcome"
                  name="outcome"
                  rows={2}
                  defaultValue={deliverable.outcome || ""}
                  placeholder="What was the result? (shown to client)"
                />
              </FormGroup>

              <FormGroup label="Client Visible" htmlFor="d-visible" className="sm:max-w-xs">
                <Select
                  id="d-visible"
                  name="isClientVisible"
                  defaultValue={deliverable.isClientVisible ? "true" : "false"}
                >
                  <option value="true">Yes — visible to client</option>
                  <option value="false">No — internal only</option>
                </Select>
              </FormGroup>

              <FormActions>
                <Button type="submit" loading={saving}>
                  Save Changes
                </Button>
              </FormActions>
            </form>
          </Card>

          {/* Notes & feedback */}
          <Card padding="lg">
            <CardHeader
              title={`Notes & Feedback (${deliverable.comments.length})`}
              actions={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowAddNote(true)}
                  leftIcon={<MessageSquare className="h-3.5 w-3.5" />}
                >
                  Add Note
                </Button>
              }
            />
            {deliverable.comments.length > 0 ? (
              <ul className="space-y-3">
                {deliverable.comments.map((c) => (
                  <li key={c.id} className="rounded-lg border border-border bg-surface-1 p-4">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-ink-primary">{c.user.name}</span>
                      <span className="text-xs text-ink-muted">{formatDate(c.createdAt)}</span>
                    </div>
                    <p className="text-sm text-ink-secondary">{c.content}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState
                compact
                icon={<MessageSquare />}
                title="No notes yet"
                description="Add feedback after the event."
              />
            )}
          </Card>
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          <Card padding="lg">
            <CardHeader title="Move status" description="Logs the transition and notifies the team" />
            <div className="flex flex-wrap gap-2">
              {STATUSES.map((s) => (
                <Button
                  key={s}
                  size="xs"
                  variant={s === deliverable.status ? "primary" : "outline"}
                  onClick={() => quickStatus(s)}
                  disabled={s === deliverable.status || statusBusy !== null}
                  loading={statusBusy === s}
                >
                  {DELIVERABLE_STATUS_LABELS[s as keyof typeof DELIVERABLE_STATUS_LABELS] || s}
                </Button>
              ))}
            </div>
          </Card>

          {needsRunner && (
            <Card padding="lg" className="border-amber-200 bg-amber-50/60">
              <div className="flex items-start gap-3">
                <UserPlus className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-amber-800">Runner needed</p>
                  <p className="mt-0.5 text-xs text-amber-700">
                    This deliverable is confirmed. Assign a runner to handle it.
                  </p>
                  <Button className="mt-3" size="sm" onClick={() => setShowAssignRunner(true)}>
                    Assign Runner
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {deliverable.runnerAssignment && (
            <Card padding="lg">
              <CardHeader title="Runner Assignment" />
              <div className="space-y-2.5 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-ink-primary">
                    {deliverable.runnerAssignment.runner?.name || "Unassigned"}
                  </span>
                  <Badge tone={statusTone(deliverable.runnerAssignment.status)}>
                    {humanize(deliverable.runnerAssignment.status)}
                  </Badge>
                </div>
                <div className="flex items-center gap-2 text-ink-secondary">
                  <Clock className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                  <span>
                    {formatDate(deliverable.runnerAssignment.eventDate)}
                    {deliverable.runnerAssignment.eventTime && (
                      <>
                        {" at "}
                        {new Date(deliverable.runnerAssignment.eventTime).toLocaleTimeString("en-US", {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </>
                    )}
                  </span>
                </div>
                {deliverable.runnerAssignment.venueName && (
                  <div className="flex items-start gap-2 text-ink-secondary">
                    <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted" />
                    <span>
                      {deliverable.runnerAssignment.venueName}
                      {deliverable.runnerAssignment.venueAddress && (
                        <span className="text-ink-muted"> — {deliverable.runnerAssignment.venueAddress}</span>
                      )}
                    </span>
                  </div>
                )}
                {deliverable.runnerAssignment.notes && (
                  <p className="text-xs text-ink-muted">{deliverable.runnerAssignment.notes}</p>
                )}
              </div>
            </Card>
          )}

          <Card padding="lg">
            <CardHeader title="Context" />
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="eyebrow">Client</dt>
                <dd className="mt-0.5 font-medium text-ink-primary">{deliverable.client.name}</dd>
              </div>
              <div>
                <dt className="eyebrow">Campaign</dt>
                <dd className="mt-0.5 text-ink-secondary">{deliverable.campaign?.name ?? "—"}</dd>
              </div>
              <div>
                <dt className="eyebrow">Mes del reporte</dt>
                <dd className="mt-0.5">
                  {reportMonths.length > 0 ? (
                    <select
                      value={`${deliverable.year}-${deliverable.month}`}
                      disabled={saving}
                      onChange={async (e) => {
                        const [y, m] = e.target.value.split("-").map(Number);
                        setSaving(true);
                        try {
                          const res = await fetch(`/api/deliverables/${deliverable.id}`, {
                            method: "PATCH",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ month: m, year: y }),
                          });
                          if (!res.ok) throw new Error();
                          toast({ title: "Mes del reporte actualizado", variant: "success" });
                          router.refresh();
                        } catch {
                          toast({ title: "No se pudo cambiar el mes", variant: "error" });
                        } finally {
                          setSaving(false);
                        }
                      }}
                      className="h-8 w-full rounded-md border border-border bg-white px-2 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-ink-primary/20"
                    >
                      {!reportMonths.some((o) => o.month === deliverable.month && o.year === deliverable.year) && (
                        <option value={`${deliverable.year}-${deliverable.month}`}>{deliverable.month}/{deliverable.year}</option>
                      )}
                      {reportMonths.map((o) => (
                        <option key={`${o.year}-${o.month}`} value={`${o.year}-${o.month}`}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="tabular text-ink-secondary">{deliverable.month}/{deliverable.year}</span>
                  )}
                  <p className="mt-1 text-2xs text-ink-muted">A qué mes de la cuota cuenta esta meta (no cambia con la fecha de la pauta).</p>
                </dd>
              </div>
              <div>
                <dt className="eyebrow">Completed</dt>
                {deliverable.status === "COMPLETED" ? (
                  <dd className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-ink-secondary">
                    <span>
                      {deliverable.closedBy ? (
                        <>
                          Cerrada por <span className="font-medium text-ink-primary">{deliverable.closedBy.name}</span>
                        </>
                      ) : (
                        <span className="text-ink-muted">Sin estratega</span>
                      )}
                      {deliverable.completedAt && (
                        <> · {closedDateFormatter.format(new Date(deliverable.completedAt))}</>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => setClosePrompt({ mode: "change" })}
                      className="text-xs font-medium text-accent2-ink underline-offset-2 hover:underline"
                    >
                      {deliverable.closedBy ? "Cambiar" : "Asignar estratega"}
                    </button>
                  </dd>
                ) : (
                  <dd className="mt-0.5 text-ink-secondary">{formatDate(deliverable.completedAt)}</dd>
                )}
              </div>
            </dl>
          </Card>
        </div>
      </div>

      {/* Who closed the goal */}
      <CloseGoalModal
        open={closePrompt !== null}
        onOpenChange={(o) => !o && setClosePrompt(null)}
        deliverable={{
          id: deliverable.id,
          title: deliverable.title,
          outcome: deliverable.outcome,
          assigneeId:
            closePrompt?.mode === "form"
              ? ((closePrompt.body.assigneeId as string | null) ?? null)
              : deliverable.assignee?.id ?? deliverable.assigneeId ?? null,
        }}
        strategists={teamMembers}
        currentUserId={currentUserId}
        initialCloserId={closePrompt?.mode === "change" ? deliverable.closedBy?.id : undefined}
        initialOutcome={
          closePrompt?.mode === "form" ? ((closePrompt.body.outcome as string | null) ?? "") : undefined
        }
        confirmLabel={closePrompt?.mode === "change" ? "Guardar" : "Confirmar cierre"}
        onConfirm={closePrompt?.mode === "form" ? confirmFormClose : undefined}
      />

      {/* Assign Runner Modal */}
      <AssignRunnerModal
        open={showAssignRunner}
        onOpenChange={setShowAssignRunner}
        deliverable={deliverable}
        runners={runners}
      />

      <ConfirmModal
        open={showDelete}
        onOpenChange={setShowDelete}
        title="Delete deliverable?"
        description={`"${deliverable.title}" will be removed. Linked tasks, files and runner assignments are kept but unlinked.`}
        confirmLabel="Delete"
        destructive
        loading={deleting}
        onConfirm={handleDelete}
      />

      {/* Add Note Modal */}
      {showAddNote && (
        <Modal
          open={showAddNote}
          onOpenChange={setShowAddNote}
          title="Add Note"
          description="Post-event feedback or notes"
        >
          <form onSubmit={addComment} className="space-y-4">
            <FormGroup label="Note" htmlFor="note-content" required>
              <Textarea
                id="note-content"
                name="content"
                rows={4}
                placeholder="Any feedback, issues, or wins..."
                required
                autoFocus
              />
            </FormGroup>
            <FormActions>
              <Button type="button" variant="secondary" onClick={() => setShowAddNote(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={notePosting}>
                Add Note
              </Button>
            </FormActions>
          </form>
        </Modal>
      )}
    </>
  );
}

function AssignRunnerModal({
  open,
  onOpenChange,
  deliverable,
  runners,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  deliverable: Deliverable;
  runners: { id: string; name: string }[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);
  const voice = useVoiceNote();

  // Combine the date + "HH:mm" in the browser's timezone and send an absolute instant,
  // so the time shown later is the one that was typed regardless of server timezone.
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

    const body = {
      runnerId: form.get("runnerId") as string,
      eventName: deliverable.title,
      eventDate,
      clientId: deliverable.clientId,
      deliverableId: deliverable.id,
      arrivalTime: toInstant(eventDate, form.get("arrivalTime")),
      eventTime: toInstant(eventDate, form.get("eventTime")),
      venueName: (form.get("venueName") as string) || undefined,
      venueAddress: (form.get("venueAddress") as string) || undefined,
      location: (form.get("location") as string) || undefined,
      itemType:
        DELIVERABLE_TYPE_LABELS[deliverable.type as keyof typeof DELIVERABLE_TYPE_LABELS] ||
        deliverable.type,
      notes: (form.get("notes") as string) || undefined,
    };

    try {
      const voiceNoteId = await voice.save();
      const res = await fetch(`/api/clients/${deliverable.clientId}/agenda`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, voiceNoteId }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        toast({
          title: "Failed to assign runner",
          description: typeof data.error === "string" ? data.error : undefined,
          variant: "error",
        });
        setLoading(false);
        return;
      }

      setLoading(false);
      if (data.conflictWarning) {
        // The assignment is saved; surface the scheduling conflict prominently.
        toast({
          title: "Scheduling conflict",
          description: `${data.conflictWarning}. The assignment was saved.`,
          variant: "error",
          duration: 10000,
        });
        router.refresh();
        return;
      }
      voice.reset();
      onOpenChange(false);
      toast({ title: "Runner assigned", variant: "success" });
      router.refresh();
    } catch (err) {
      toast({ title: "Could not assign the runner", description: err instanceof Error ? err.message : undefined, variant: "error" });
      setLoading(false);
    }
  }

  return (
    <Modal
      open={open}
      onOpenChange={(o) => { if (!o) voice.reset(); onOpenChange(o); }}
      title="Assign Runner"
      description={`${deliverable.title} — ${deliverable.client.name}`}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {runners.length === 0 && (
          <Card padding="sm" className="border-amber-200 bg-amber-50/60">
            <p className="text-sm text-amber-800">No active runners found. Add a runner in Settings first.</p>
          </Card>
        )}

        <FormGroup label="Runner" htmlFor="ar-runner" required>
          <Select id="ar-runner" name="runnerId" required>
            <option value="">Select runner...</option>
            {runners.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </FormGroup>

        <FormGroup label="Event Date" htmlFor="ar-date" required>
          <Input
            id="ar-date"
            name="eventDate"
            type="date"
            required
            defaultValue={deliverable.dueDate ? new Date(deliverable.dueDate).toISOString().split("T")[0] : ""}
          />
        </FormGroup>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormGroup label="Arrival Time" htmlFor="ar-arrival">
            <Input id="ar-arrival" name="arrivalTime" type="time" />
          </FormGroup>
          <FormGroup label="Event Time (On Air)" htmlFor="ar-event">
            <Input id="ar-event" name="eventTime" type="time" />
          </FormGroup>
        </div>

        <FormGroup label="Venue Name" htmlFor="ar-venue">
          <Input id="ar-venue" name="venueName" placeholder="e.g., Telemundo Center" />
        </FormGroup>

        <FormGroup label="Venue Address" htmlFor="ar-address">
          <Input id="ar-address" name="venueAddress" placeholder="Full address..." />
        </FormGroup>

        <FormGroup label="City / Location" htmlFor="ar-location">
          <Input id="ar-location" name="location" placeholder="e.g., Miami, FL" />
        </FormGroup>

        <FormGroup label="Notes for Runner" htmlFor="ar-notes">
          <Textarea id="ar-notes" name="notes" rows={2} placeholder="Logistics details..." />
        </FormGroup>

        <VoiceNoteField note={voice} />

        <FormActions>
          <Button type="button" variant="secondary" onClick={() => { voice.reset(); onOpenChange(false); }}>
            Cancel
          </Button>
          <Button type="submit" loading={loading} disabled={voice.recording}>
            Assign Runner
          </Button>
        </FormActions>
      </form>
    </Modal>
  );
}
