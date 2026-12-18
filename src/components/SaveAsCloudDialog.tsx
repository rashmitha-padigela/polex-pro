// "Save As" to the cloud: creates a new project in the user's account and
// stores the current design under it, so it opens on any computer.
import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useCreateProject, PROJECT_COLORS, type Project } from "@/lib/projects";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  currentName?: string | null;
  getDesign: () => unknown;
  onSaved: (project: Project) => void;
}

export function SaveAsCloudDialog({ open, onOpenChange, currentName, getDesign, onSaved }: Props) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState(PROJECT_COLORS[0]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const create = useCreateProject();

  useEffect(() => {
    if (open) {
      setName(currentName ? `Copy of ${currentName}` : "New Pole Project");
      setDescription(""); setErr(null);
    }
  }, [open, currentName]);

  async function submit() {
    if (!name.trim()) { setErr("Enter a project name."); return; }
    setBusy(true); setErr(null);
    try {
      const project = await create.mutateAsync({ name, description, color, icon: "bolt" });
      const { data: auth } = await supabase.auth.getUser();
      const { error } = await supabase.from("project_designs").upsert(
        {
          project_id: project.id,
          data: JSON.parse(JSON.stringify(getDesign())),
          saved_by: auth.user?.id ?? null,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "project_id" },
      );
      if (error) throw new Error(`Project created, but the design could not be saved: ${error.message}`);
      onSaved(project);
      toast.success(`Saved to cloud as "${project.name}"`);
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save As — Cloud project</DialogTitle>
          <DialogDescription>
            Saves this design as a new project in your account, available on any computer you sign in from.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="block text-xs font-medium">
            Project name
            <input
              autoFocus value={name} onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void submit(); }}
              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
            />
          </label>
          <label className="block text-xs font-medium">
            Description (optional)
            <textarea
              value={description} onChange={(e) => setDescription(e.target.value)} rows={2}
              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
            />
          </label>
          <div className="flex gap-1.5">
            {PROJECT_COLORS.map((c) => (
              <button
                key={c} type="button" onClick={() => setColor(c)} aria-label={`Color ${c}`}
                className={`w-6 h-6 rounded-full border-2 ${color === c ? "border-foreground" : "border-transparent"}`}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>
          {err && <p className="text-xs text-destructive">{err}</p>}
        </div>
        <DialogFooter>
          <button onClick={() => onOpenChange(false)} disabled={busy}
            className="px-3 py-1.5 text-sm rounded-md border border-border hover:bg-accent">Cancel</button>
          <button onClick={() => void submit()} disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-md bg-primary text-primary-foreground disabled:opacity-60">
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save to cloud
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
