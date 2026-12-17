"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, FormActions, Textarea } from "@/components/ui/form-field";
import { Card, CardHeader } from "@/components/ui/card";
import { useToast } from "@/components/ui/toast";
import { apiErrorMessage } from "@/lib/form-helpers";

/** About of the client for the runner: who they are and how to introduce them. Every pauta of theirs shows it. */
export function RunnerAboutCard({ clientId, about, canEdit }: { clientId: string; about: string | null; canEdit: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const runnerAbout = String(new FormData(e.currentTarget).get("about") ?? "").trim() || null;
    setSaving(true);
    try {
      const res = await fetch(`/api/clients/${clientId}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ runnerAbout }) });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toast({ title: apiErrorMessage(data, "No se pudo guardar el About"), variant: "error" }); return; }
      toast({ title: "About guardado", description: runnerAbout ? "Los runners ya lo ven en las pautas de este cliente." : undefined, variant: "success" });
      setEditing(false);
      router.refresh();
    } catch {
      toast({ title: "No se pudo guardar el About", variant: "error" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card padding="lg" id="about">
      <CardHeader
        title="About para el runner"
        description="Quién es y cómo presentarlo. Sale en cada pauta suya."
        actions={canEdit && !editing && about ? <Button type="button" variant="secondary" size="sm" leftIcon={<Pencil className="h-4 w-4" />} onClick={() => setEditing(true)}>Editar</Button> : undefined}
      />
      {editing ? (
        <form onSubmit={save} className="space-y-4">
          <Textarea name="about" aria-label="About para el runner" rows={7} maxLength={1500} defaultValue={about ?? ""} autoFocus placeholder={"Quién es, en una frase\nCómo presentarlo (nombre y título)\nQué promociona ahora\nQué evitar"} />
          <FormActions>
            <Button type="button" variant="secondary" onClick={() => setEditing(false)}>Cancelar</Button>
            <Button type="submit" loading={saving}>Guardar</Button>
          </FormActions>
        </form>
      ) : about ? (
        <p className="whitespace-pre-line break-words text-sm text-ink-secondary">{about}</p>
      ) : (
        <div className="space-y-3">
          <Badge tone="warning" size="sm" dot>Falta el About</Badge>
          <p className="text-sm text-ink-secondary">Hay que escribirlo para que el runner sepa cómo presentar a este cliente.</p>
          {canEdit && <Button type="button" size="sm" onClick={() => setEditing(true)}>Escribir el About</Button>}
        </div>
      )}
    </Card>
  );
}
