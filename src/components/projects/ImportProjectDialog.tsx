import { useState } from 'react';
import { Upload, FileCheck, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { parseProjectImport, projectMetrics, DIVISIONS, PROJECT_STATUSES, type Division, type ProjectStatus } from '@/lib/project-hub';
import { useCreateProject, type Project } from '@/lib/projects';

export function ImportProjectDialog({ open, onClose, onImported }: { open: boolean; onClose: () => void; onImported: (project: Project) => void }) {
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof parseProjectImport>> | null>(null);
  const [filename, setFilename] = useState(''); const [size, setSize] = useState(0);
  const [name, setName] = useState(''); const [division, setDivision] = useState<Division>('distribution');
  const [status, setStatus] = useState<ProjectStatus>('planning'); const [error, setError] = useState(''); const [reading, setReading] = useState(false);
  const create = useCreateProject(); const pending = reading || create.isPending;
  async function inspect(file?: File) {
    if (!file || pending) return;
    setReading(true); setError(''); setPreview(null); setFilename(file.name); setSize(file.size);
    try { const result = await parseProjectImport(file); setPreview(result); setName(result.name); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not read this file.'); }
    finally { setReading(false); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (!preview) return;
    try { const p = await create.mutateAsync({ name, division, status, design: preview.design, icon: 'bolt' }); onImported(p); onClose(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Import failed.'); }
  }
  const metrics = preview ? projectMetrics(preview.design) : null;
  return <Dialog open={open} onOpenChange={v => { if (!v && !pending) onClose(); }}><DialogContent className="max-h-[90dvh] overflow-y-auto max-w-xl rounded-lg">
    <DialogTitle>Import project</DialogTitle><DialogDescription>POLE X PRO · Engineering file intake</DialogDescription>
    <form onSubmit={submit} className="space-y-4">
      <label className="flex flex-col items-center gap-2 border border-dashed border-primary/40 rounded-md bg-accent/30 p-6 cursor-pointer text-center" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void inspect(e.dataTransfer.files[0]); }}>
        {reading ? <Loader2 className="size-7 text-primary animate-spin"/> : preview ? <FileCheck className="size-7 text-success"/> : <Upload className="size-7 text-primary"/>}
        <span className="text-sm font-medium break-all">{filename || 'Select or drop a project file'}</span>
        <span className="text-xs text-muted-foreground">{filename ? `${(size / 1024).toFixed(1)} KB` : 'JSON · POLEX · PSI · SPIDA · PPLX · BAK · XLSX · KMZ · KML · DXF / up to 80 MB'}</span>
        <input aria-label="Project file" type="file" className="sr-only" disabled={pending} accept=".json,.polex,.psi,.poleproj,.spida,.calc,.pplx,.bak,.xlsx,.kmz,.kml,.dxf" onChange={e => void inspect(e.target.files?.[0])}/>
      </label>
      {metrics && <div className="grid grid-cols-3 divide-x divide-border border-y border-border py-3 text-center"><div><strong>{metrics.poles}</strong><p className="text-xs text-muted-foreground">Poles</p></div><div><strong>{metrics.spans}</strong><p className="text-xs text-muted-foreground">Spans</p></div><div><strong>{metrics.features || metrics.library}</strong><p className="text-xs text-muted-foreground">{metrics.library ? 'Property sets' : 'Drawing features'}</p></div></div>}
      {preview && <><label className="block text-xs font-medium">Project name<input required className="mt-1 w-full rounded-md border border-input bg-surface px-3 py-2 text-sm" value={name} onChange={e => setName(e.target.value)}/></label>
        <div className="grid sm:grid-cols-2 gap-3"><label className="text-xs font-medium">Engineering division<select className="mt-1 w-full rounded-md border border-input bg-surface p-2 text-sm" value={division} onChange={e => setDivision(e.target.value as Division)}>{Object.entries(DIVISIONS).map(([k,v]) => <option key={k} value={k}>{v}</option>)}</select></label><label className="text-xs font-medium">Initial status<select className="mt-1 w-full rounded-md border border-input bg-surface p-2 text-sm" value={status} onChange={e => setStatus(e.target.value as ProjectStatus)}>{Object.entries(PROJECT_STATUSES).map(([k,v]) => <option key={k} value={k}>{v.label}</option>)}</select></label></div>
        {preview.warnings.length > 0 && <ul className="max-h-32 overflow-y-auto text-xs text-warning space-y-2" aria-label="Import notes">{preview.warnings.map((w,i) => <li key={i}>{w}</li>)}</ul>}
      </>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2"><Button variant="ghost" type="button" disabled={pending} onClick={onClose}>Cancel</Button><Button type="submit" disabled={!preview || !name.trim() || pending}>{create.isPending ? 'Importing…' : 'Import & open'}</Button></div>
    </form>
  </DialogContent></Dialog>;
}