import { createFileRoute, useNavigate, Link } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FolderKanban, Plus, Search, Loader2, ArrowUpRight, Upload, LayoutGrid, List, MoreHorizontal, Pencil, Trash2, Download, Copy, Activity, ClipboardCheck, CheckCircle2 } from 'lucide-react';
import { toast } from 'sonner';
import { projectIcon, useProjects, useCreateProject, type Project } from '@/lib/projects';
import { CreateProjectDialog } from '@/components/projects/CreateProjectDialog';
import { DeleteProjectDialog } from '@/components/projects/DeleteProjectDialog';
import { ImportProjectDialog } from '@/components/projects/ImportProjectDialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { PROJECT_STATUSES, DIVISIONS, projectMetrics, type ProjectStatus, type HubDesign } from '@/lib/project-hub';
import { supabase } from '@/integrations/supabase/client';
import { readLocalDesign } from '@/lib/design-persistence';
import { buildLocalProjectFile, downloadProjectFile } from '@/lib/local-project-file';

export const Route = createFileRoute('/_app/projects')({
  head: () => ({ meta: [
    { title: 'Engineering Projects Hub — POLE X PRO' },
    { name: 'description', content: 'Manage engineering project lifecycles, import CAD designs and open your dedicated 3D Design Space.' },
    { property: 'og:title', content: 'Engineering Projects Hub — POLE X PRO' },
    { property: 'og:description', content: 'Your utility engineering project registry, file intake and structural workflow.' },
    { property: 'og:type', content: 'website' }, { name: 'twitter:card', content: 'summary_large_image' },
  ] }), component: Projects,
});
function Projects() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false); const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null); const [deleting, setDeleting] = useState<Project | null>(null);
  const [q, setQ] = useState(''); const [status, setStatus] = useState<ProjectStatus | 'all'>('all'); const [view, setView] = useState<'grid'|'list'>('grid');
  const { data: projects = [], isLoading, error, refetch } = useProjects(); const create = useCreateProject();
  const [local, setLocal] = useState<Record<string, HubDesign>>({});
  useEffect(() => { const next: Record<string, HubDesign> = {}; for (const p of projects) { const d = readLocalDesign(p.id) as HubDesign | null; if (d) next[p.id] = d; } setLocal(next); }, [projects]);
  const { data: saved = [], error: designError } = useQuery({ queryKey: ['project-hub-designs', projects.map(p => p.id)], enabled: !!projects.length, queryFn: async () => {
    const { data, error } = await supabase.from('project_designs').select('project_id,data,updated_at').in('project_id', projects.map(p => p.id));
    if (error) throw error; return data ?? [];
  } });
  const designs = useMemo(() => { const result = { ...local }; for (const row of saved) { if ((local[row.project_id]?.savedAt ?? 0) <= Date.parse(row.updated_at)) result[row.project_id] = row.data as unknown as HubDesign; } return result; }, [saved, local]);
  const filtered = projects.filter(p => (status === 'all' || p.status === status) && [p.name,p.code,p.customer,p.description].some(v => v?.toLowerCase().includes(q.trim().toLowerCase())));
  function openDesign(p: Project) { try { localStorage.setItem('pd:activeProject', p.id); void navigate({ to: '/pole-designer' }); } catch { toast.error('Browser storage is unavailable. Project could not be activated.'); } }
  async function duplicate(p: Project) {
    try { const copied = await create.mutateAsync({ name: `${p.name} — Copy`, description: p.description ?? '', code: '', customer: p.customer ?? '', division: p.division, status: 'planning', color: p.color ?? undefined, icon: p.icon ?? undefined, design: designs[p.id] }); toast.success(`Created ${copied.name}`); }
    catch (e) { toast.error(e instanceof Error ? e.message : 'Could not duplicate project.'); }
  }
  const stats = [
    { label: 'Managed projects', count: projects.length, icon: FolderKanban, tone: 'text-primary' },
    { label: 'Structural loading', count: projects.filter(p => p.status === 'active').length, icon: Activity, tone: 'text-info' },
    { label: 'Engineering review', count: projects.filter(p => p.status === 'on_hold').length, icon: ClipboardCheck, tone: 'text-warning' },
    { label: 'Completed projects', count: projects.filter(p => p.status === 'completed').length, icon: CheckCircle2, tone: 'text-success' },
  ];
  return <div className="min-w-0 space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-6">
      <div><p className="text-[10px] font-mono uppercase tracking-widest text-primary mb-2">POLE X PRO / Engineering workspace</p><h1 className="text-3xl font-semibold tracking-normal">Projects</h1><p className="text-sm text-muted-foreground mt-2">Design registry & engineering command center</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setImporting(true)}><Upload/>Import project</Button><Button onClick={() => setOpen(true)}><Plus/>Create project</Button></div>
    </header>
    <section aria-label="Project statistics" className="grid grid-cols-2 lg:grid-cols-4 border-y border-border divide-x divide-border bg-surface">
      {stats.map(s => <div key={s.label} className="p-4 sm:p-5"><div className="flex items-center justify-between gap-2"><span className="text-[11px] uppercase font-medium text-muted-foreground">{s.label}</span><s.icon className={`size-4 shrink-0 ${s.tone}`}/></div><div className={`mt-3 font-display text-[34px] font-bold leading-none tracking-[-0.04em] tabular-nums ${s.count ? s.tone : 'text-foreground/40'}`}>{isLoading ? '—' : s.count}</div></div>)}
    </section>
    <section className="space-y-4">
      <div className="flex flex-wrap justify-between items-center gap-3"><label className="flex items-center gap-2 border border-input bg-surface rounded-md px-3 w-full sm:w-80"><Search className="size-4 text-muted-foreground"/><input aria-label="Search projects" placeholder="Name, project code, customer…" className="min-w-0 flex-1 py-2.5 bg-transparent text-sm outline-none" value={q} onChange={e => setQ(e.target.value)}/></label><div className="flex items-center gap-2"><span className="text-xs text-muted-foreground">{filtered.length} projects</span><Button variant={view === 'grid' ? 'secondary' : 'ghost'} size="icon" title="Grid view" aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid/></Button><Button variant={view === 'list' ? 'secondary' : 'ghost'} size="icon" title="List view" aria-label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')}><List/></Button></div></div>
      <div role="tablist" aria-label="Project lifecycle" className="flex overflow-x-auto border-b border-border gap-1 pb-2">{(['all','active','planning','on_hold','completed','archived'] as const).map(k => <Button key={k} role="tab" aria-selected={status === k} variant={status === k ? 'secondary' : 'ghost'} size="sm" onClick={() => setStatus(k)}>{k === 'all' ? 'All Projects' : PROJECT_STATUSES[k].label}</Button>)}</div>
      {error ? <div role="alert" className="py-10 text-center"><p className="text-destructive">Projects could not be loaded.</p><Button variant="outline" onClick={() => void refetch()} className="mt-3">Retry</Button></div> : isLoading ? <Loader2 className="mx-auto my-16 animate-spin text-primary"/> : !filtered.length ? <div className="py-16 text-center border-b border-border"><FolderKanban className="size-10 mx-auto text-muted-foreground mb-4"/><h2 className="font-semibold">{projects.length ? 'No matching projects' : 'Your project registry is ready'}</h2><Button variant="outline" onClick={() => setOpen(true)} className="mt-4"><Plus/>Create project</Button></div> : <div className={view === 'grid' ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4' : 'flex flex-col gap-3'}>{filtered.map(p => {
        const Icon = projectIcon(p.icon); const lifecycle = PROJECT_STATUSES[p.status] ?? PROJECT_STATUSES.planning; const design = designs[p.id]; const metrics = projectMetrics(design ?? null);
        return <article key={p.id} className={`rounded-lg border border-border border-t-2 border-t-primary/60 bg-surface transition-shadow hover:shadow-elevation-2 min-w-0 ${view === 'list' ? 'lg:grid lg:grid-cols-[1fr_1fr_auto] lg:items-center' : ''}`}>
          <div className="p-5"><div className="flex items-center justify-between gap-2 mb-4"><span className="text-[10px] uppercase font-mono text-primary">{p.division ? DIVISIONS[p.division] : 'Engineering'} / {p.code || 'Unassigned code'}</span><DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-7 shrink-0" aria-label={`Actions for ${p.name}`}><MoreHorizontal/></Button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => setEditing(p)}><Pencil/>Edit details</DropdownMenuItem><DropdownMenuItem disabled={create.isPending || (!design && !!designError)} onSelect={() => void duplicate(p)}><Copy/>Duplicate project</DropdownMenuItem><DropdownMenuItem disabled={!design} onSelect={() => { if (design) downloadProjectFile(buildLocalProjectFile(design, p.name), p.name); }}><Download/>Export CAD package</DropdownMenuItem><DropdownMenuItem onSelect={() => setDeleting(p)} className="text-destructive"><Trash2/>Delete project</DropdownMenuItem></DropdownMenuContent></DropdownMenu></div>
          <div className="flex gap-3 items-start"><div className="rounded-md bg-accent p-2 text-primary"><Icon className="size-5"/></div><div className="min-w-0"><h2 className="font-semibold text-base break-words">{p.name}</h2><p className="text-xs text-muted-foreground mt-1 break-words">{p.customer || 'Customer not specified'}</p></div></div>
          <div className={`mt-4 flex items-center gap-2 w-fit rounded-sm px-2 py-1 text-[11px] font-medium ${lifecycle.tone}`}><span className="size-1.5 rounded-full bg-current shrink-0"/>{lifecycle.label.toUpperCase()}</div><p className="text-[11px] text-muted-foreground mt-1.5">{lifecycle.phase}</p></div>
          <div className="px-5 pb-4"><div className="grid grid-cols-2 gap-x-3 gap-y-4 border-y border-border py-4"><Metric label="Structures" value={metrics ? `${metrics.poles} poles` : 'Not loaded'}/><Metric label="Connected spans" value={metrics ? String(metrics.spans) : '—'}/><Metric label="Materials" value={metrics?.materials || 'Not specified'}/><Metric label="Route length" value={metrics?.route_ft != null ? `${(metrics.route_ft/5280).toFixed(2)} mi` : 'Not established'}/></div><div className="mt-3 text-[11px] space-y-2"><div className="flex flex-wrap justify-between gap-2"><span className="text-muted-foreground">{metrics?.criteria || 'NESC criteria not saved'}</span><span className={metrics?.analysis === 'pass' ? 'text-success' : metrics?.analysis === 'fail' ? 'text-destructive' : 'text-muted-foreground'}>{metrics?.analysis?.toUpperCase() || 'Not analyzed'}</span></div><div className="flex justify-between text-muted-foreground"><span>Peak pole utilization</span><span>{metrics?.maxUsage != null ? `${metrics.maxUsage.toFixed(1)}%` : '—'}</span></div>{metrics?.progress != null && <div className="flex justify-between text-muted-foreground"><span>Structures passing analysis</span><span>{metrics.progress}%</span></div>}</div><div className="text-[11px] text-muted-foreground mt-3 flex flex-wrap justify-between gap-2"><span>{metrics?.library ? `${metrics.library} library property sets` : metrics?.features ? `${metrics.features} reference features` : 'Analysis available in Design Space'}</span><span>{new Date(p.updated_at).toLocaleDateString()}</span></div></div>
          <div className="px-5 pb-4"><Button variant="outline" className="w-full lg:whitespace-nowrap" onClick={() => openDesign(p)}>Open Design Space<ArrowUpRight/></Button><div className="flex justify-between mt-3 text-[11px]"><Link to="/project/$projectId" params={{ projectId: p.id }} className="text-primary">Project details</Link><Link to="/project/$projectId" params={{ projectId: p.id }} className="text-muted-foreground">Inventory & reports</Link></div></div>
        </article>;
      })}</div>}
    </section>
    <CreateProjectDialog open={open} onClose={() => setOpen(false)} onCreated={openDesign}/><CreateProjectDialog open={!!editing} project={editing} onClose={() => setEditing(null)}/><DeleteProjectDialog project={deleting} onClose={() => setDeleting(null)}/>
    {importing && <ImportProjectDialog open onClose={() => setImporting(false)} onImported={openDesign}/>}
  </div>;
}
function Metric({ label, value }: { label: string; value: string }) { return <div className="min-w-0"><p className="text-[10px] uppercase text-muted-foreground mb-1">{label}</p><p className="text-xs font-mono capitalize break-words">{value}</p></div>; }
