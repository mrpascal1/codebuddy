import { useEffect, useMemo, useState } from 'react';
import { Braces, Check, ClipboardCopy, Download, FileText, Loader2, Map as MapIcon, Network, Shapes, Sheet, Syringe, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { cn } from '@/lib/utils';
import { toCsv } from '@/core/export/csv';
import { MERMAID_LIMITS, toDot, toMermaid } from '@/core/export/graphText';
import { sceneToSvg } from '@/core/export/svg';
import { zip } from '@/core/export/zip';
import { layoutGraph } from '@/app/graph/layout';
import { downloadBlob, exportName, svgSize, svgToPng } from './files';
import { mapToSvg } from './mapSvg';
import { paintGraph, textGraph, type GraphExportInput } from './paint';
import { buildReport, type ReportData } from './report';
import { TABLE_ORDER, TABLE_TITLE, buildTable, type TableData, type TableKey } from './tables';
import type { MapKind, MapNode, QualityColorBy } from '@/app/quality/qualityModel';

export type GraphKey = 'modules' | 'code' | 'di';

/** A graph as the view currently shows it; worked out only when picked in the dialog. */
export interface PreparedGraph {
  input?: GraphExportInput;
  /** Why there is nothing to export. */
  empty?: string;
  nodes: number;
  links: number;
}

export interface GraphSource {
  key: GraphKey;
  title: string;
  /** Level, scope and focus in words, e.g. "Packages · focus: core.data". */
  detail: string;
  /** File-name part, e.g. `code-packages`. */
  stem: string;
  prepare: () => PreparedGraph;
}

export interface MapSource {
  detail: string;
  stem: string;
  empty?: string;
  prepare: () => { root: MapNode; kind: MapKind; colorBy: QualityColorBy } | undefined;
}

export interface ExportSources {
  project: string;
  filterText: string;
  graphs: GraphSource[];
  map: MapSource;
  tableData: () => TableData;
  /** Report data without the module graph picture, plus the module graph to draw into it. */
  reportData: () => Omit<ReportData, 'moduleGraphSvg'> & { moduleGraph?: GraphExportInput };
  saveJson: () => void;
}

type Item = GraphKey | 'map' | 'tables' | 'report' | 'json';
type GraphFormat = 'svg' | 'png' | 'mermaid' | 'dot';
type Status = { kind: 'busy'; text: string } | { kind: 'done'; text: string } | { kind: 'error'; text: string } | null;

const ICON: Record<Item, typeof Network> = { modules: Network, code: Shapes, di: Syringe, map: MapIcon, tables: Sheet, report: FileText, json: Braces };

/** Copies text, falling back to a hidden text area where the Clipboard API isn't allowed. */
async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('The browser did not allow copying. Use Download instead.');
  }
}

const count = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}`;

async function graphSvg(input: GraphExportInput, title: string, subtitle: string): Promise<string> {
  const laid = await layoutGraph(input.graph, input.layout);
  return sceneToSvg(paintGraph(input, laid, title, subtitle));
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: ExportSources;
  /** Item to start on (the current view's). */
  initial: Item;
}

/** One place to export everything: graph pictures and text, the Quality map, CSV tables, the HTML report, JSON. */
export function ExportDialog({ open, onOpenChange, sources, initial }: Props) {
  const [item, setItem] = useState<Item>(initial);
  const [format, setFormat] = useState<GraphFormat>('svg');
  const [mapFormat, setMapFormat] = useState<'svg' | 'png'>('svg');
  const [scale, setScale] = useState(2);
  const [tables, setTables] = useState<Set<TableKey>>(() => new Set(TABLE_ORDER));
  const [status, setStatus] = useState<Status>(null);

  useEffect(() => {
    if (open) {
      setItem(initial);
      setStatus(null);
    }
    // Only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => setStatus(null), [item, format, mapFormat, scale]);

  const graphSource = sources.graphs.find((g) => g.key === item);
  const prepared = useMemo(() => (open && graphSource ? graphSource.prepare() : undefined), [open, graphSource]);
  const tableData = useMemo(() => (open && item === 'tables' ? sources.tableData() : undefined), [open, item, sources]);
  const tableRows = useMemo(() => (tableData ? new Map(TABLE_ORDER.map((k) => [k, buildTable(k, tableData)])) : undefined), [tableData]);

  const title = (what: string) => `${sources.project} · ${what}`;
  const busy = status?.kind === 'busy';

  const run = async (text: string, job: () => Promise<string>) => {
    setStatus({ kind: 'busy', text });
    try {
      setStatus({ kind: 'done', text: await job() });
    } catch (e) {
      setStatus({ kind: 'error', text: e instanceof Error ? e.message : String(e) });
    }
  };

  const textOf = (g: GraphSource, input: GraphExportInput, f: 'mermaid' | 'dot') => {
    const tg = textGraph(input, title(g.title), [`${g.detail}`, `Filter: ${sources.filterText}`, 'Exported from CodeBuddy']);
    return f === 'mermaid' ? toMermaid(tg) : toDot(tg);
  };
  const mermaidWarning = useMemo(() => {
    if (!graphSource || !prepared?.input || format !== 'mermaid') return undefined;
    const text = textOf(graphSource, prepared.input, 'mermaid');
    return prepared.links > MERMAID_LIMITS.edges || text.length > MERMAID_LIMITS.chars
      ? `This graph has ${count(prepared.links, 'link')} and ${text.length.toLocaleString()} characters. Some Mermaid renderers refuse more than ${MERMAID_LIMITS.edges} links or ${MERMAID_LIMITS.chars.toLocaleString()} characters (GitHub and older Mermaid versions among them). DOT has no such limit.`
      : undefined;
    // textOf only reads props
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphSource, prepared, format]);

  const exportGraph = (copy: boolean) => {
    const g = graphSource;
    const input = prepared?.input;
    if (!g || !input) return;
    const subtitle = `${g.detail} · ${sources.filterText}`;
    if (format === 'mermaid' || format === 'dot') {
      const text = textOf(g, input, format);
      const name = exportName(sources.project, g.stem, format === 'mermaid' ? 'mmd' : 'dot');
      if (copy) return run('Copying…', async () => (await copyText(text), `Copied ${format === 'mermaid' ? 'Mermaid' : 'DOT'} text (${text.length.toLocaleString()} characters).`));
      downloadBlob(name, new Blob([text], { type: 'text/plain;charset=utf-8' }));
      setStatus({ kind: 'done', text: `Saved ${name}.` });
      return;
    }
    void run(`Laying out ${count(prepared.nodes, 'node')}…`, async () => {
      const svg = await graphSvg(input, title(g.title), subtitle);
      if (format === 'svg') {
        const name = exportName(sources.project, g.stem, 'svg');
        downloadBlob(name, new Blob([svg], { type: 'image/svg+xml' }));
        return `Saved ${name}.`;
      }
      return savePng(svg, g.stem);
    });
  };

  const savePng = async (svg: string, stem: string) => {
    const { w, h } = svgSize(svg);
    const png = await svgToPng(svg, w, h, scale);
    const name = exportName(sources.project, stem, 'png');
    downloadBlob(name, png.blob);
    const note = png.scale < scale - 1e-6 ? ` Scaled down to ${png.scale.toFixed(2)}× to stay within the browser's image size limit.` : '';
    return `Saved ${name} (${png.width.toLocaleString()} × ${png.height.toLocaleString()} px).${note}`;
  };

  const mapPrepared = useMemo(() => (open && item === 'map' && !sources.map.empty ? sources.map.prepare() : undefined), [open, item, sources]);
  const exportMap = () => {
    const m = mapPrepared;
    if (!m) return;
    void run('Drawing the map…', async () => {
      const svg = mapToSvg(m.root, m.kind, m.colorBy, title(`Quality map · ${m.kind === 'treemap' ? 'Treemap' : m.kind === 'sunburst' ? 'Sunburst' : 'Circle packing'}`), `${sources.map.detail} · ${sources.filterText}`);
      if (mapFormat === 'svg') {
        const name = exportName(sources.project, sources.map.stem, 'svg');
        downloadBlob(name, new Blob([svg], { type: 'image/svg+xml' }));
        return `Saved ${name}.`;
      }
      return savePng(svg, sources.map.stem);
    });
  };

  const exportTables = () => {
    if (!tableRows) return;
    const picked = TABLE_ORDER.filter((k) => tables.has(k));
    if (!picked.length) return;
    const enc = new TextEncoder();
    if (picked.length === 1) {
      const t = tableRows.get(picked[0]!)!;
      const name = exportName(sources.project, t.name.replace(/\.csv$/, ''), 'csv');
      downloadBlob(name, new Blob([toCsv(t.headers, t.rows)], { type: 'text/csv;charset=utf-8' }));
      setStatus({ kind: 'done', text: `Saved ${name}.` });
      return;
    }
    const bytes = zip(picked.map((k) => {
      const t = tableRows.get(k)!;
      return { name: t.name, data: enc.encode(toCsv(t.headers, t.rows)) };
    }));
    const name = exportName(sources.project, 'tables', 'zip');
    downloadBlob(name, new Blob([bytes as BlobPart], { type: 'application/zip' }));
    setStatus({ kind: 'done', text: `Saved ${name} with ${picked.length} tables.` });
  };

  const exportReport = () =>
    run('Writing the report…', async () => {
      const { moduleGraph, ...data } = sources.reportData();
      const moduleGraphSvg = moduleGraph ? await graphSvg(moduleGraph, title('Module graph'), sources.filterText) : undefined;
      const html = buildReport({ ...data, moduleGraphSvg });
      const name = exportName(sources.project, 'report', 'html');
      downloadBlob(name, new Blob([html], { type: 'text/html;charset=utf-8' }));
      return `Saved ${name}.`;
    });

  const items: { key: Item; label: string; detail?: string }[] = [
    ...sources.graphs.map((g) => ({ key: g.key as Item, label: g.title, detail: g.detail })),
    { key: 'map', label: 'Quality map', detail: sources.map.detail },
    { key: 'tables', label: 'Tables (CSV)', detail: 'Metrics, classes, problems, cycles, libraries, DI' },
    { key: 'report', label: 'HTML report', detail: 'One page to share or print' },
    { key: 'json', label: 'Analysis (JSON)', detail: 'Re-open it in CodeBuddy later' },
  ];

  let panel: React.ReactNode;
  if (graphSource) {
    const empty = prepared?.empty;
    panel = (
      <>
        <PanelHead title={graphSource.title} detail={graphSource.detail} extra={prepared && !empty ? `${count(prepared.nodes, 'node')} · ${count(prepared.links, 'link')}` : undefined} />
        {empty ? (
          <Note tone="muted" testId="export-empty">{empty}</Note>
        ) : (
          <>
            <Field label="Format">
              <ToggleGroup type="single" variant="outline" size="sm" value={format} onValueChange={(v) => v && setFormat(v as GraphFormat)} aria-label="Format" data-testid="export-format">
                <ToggleGroupItem value="svg" data-testid="format-svg">SVG</ToggleGroupItem>
                <ToggleGroupItem value="png" data-testid="format-png">PNG</ToggleGroupItem>
                <ToggleGroupItem value="mermaid" data-testid="format-mermaid">Mermaid</ToggleGroupItem>
                <ToggleGroupItem value="dot" data-testid="format-dot">DOT</ToggleGroupItem>
              </ToggleGroup>
            </Field>
            {format === 'png' && <ScalePicker scale={scale} onScale={setScale} />}
            <p className="text-xs text-muted-foreground">
              {format === 'svg' || format === 'png'
                ? 'The whole graph as the view lays it out, in light colours, with a legend.'
                : format === 'mermaid'
                  ? 'A Mermaid flowchart (renders in GitHub, GitLab and many Markdown editors). Groups become subgraphs.'
                  : 'A Graphviz DOT file. Groups become clusters; open it with Graphviz or any DOT viewer.'}
            </p>
            {mermaidWarning && <Note tone="warn" testId="mermaid-warning">{mermaidWarning}</Note>}
            <div className="flex gap-2">
              <Button onClick={() => exportGraph(false)} disabled={busy} data-testid="export-download">
                <Download /> Download
              </Button>
              {(format === 'mermaid' || format === 'dot') && (
                <Button variant="outline" onClick={() => exportGraph(true)} disabled={busy} data-testid="export-copy">
                  <ClipboardCopy /> Copy
                </Button>
              )}
            </div>
          </>
        )}
      </>
    );
  } else if (item === 'map') {
    panel = (
      <>
        <PanelHead title="Quality map" detail={sources.map.detail} />
        {sources.map.empty ? (
          <Note tone="muted" testId="export-empty">{sources.map.empty}</Note>
        ) : (
          <>
            <Field label="Format">
              <ToggleGroup type="single" variant="outline" size="sm" value={mapFormat} onValueChange={(v) => v && setMapFormat(v as 'svg' | 'png')} aria-label="Format" data-testid="export-format">
                <ToggleGroupItem value="svg" data-testid="format-svg">SVG</ToggleGroupItem>
                <ToggleGroupItem value="png" data-testid="format-png">PNG</ToggleGroupItem>
              </ToggleGroup>
            </Field>
            {mapFormat === 'png' && <ScalePicker scale={scale} onScale={setScale} />}
            <p className="text-xs text-muted-foreground">The map type, zoom and colour you have in the Quality tab, in light colours, with a legend.</p>
            <div>
              <Button onClick={exportMap} disabled={busy} data-testid="export-download">
                <Download /> Download
              </Button>
            </div>
          </>
        )}
      </>
    );
  } else if (item === 'tables') {
    const picked = TABLE_ORDER.filter((k) => tables.has(k));
    panel = (
      <>
        <PanelHead title="Tables (CSV)" detail="Comma-separated, UTF-8 (opens in Excel, Numbers and Google Sheets). Several tables are saved together in one ZIP file." />
        <div className="space-y-1.5" data-testid="export-tables">
          {TABLE_ORDER.map((k) => (
            <div key={k} className="flex items-center gap-2">
              <Checkbox
                id={`table-${k}`}
                checked={tables.has(k)}
                onCheckedChange={(c) =>
                  setTables((s) => {
                    const next = new Set(s);
                    if (c) next.add(k);
                    else next.delete(k);
                    return next;
                  })
                }
                data-testid={`table-${k}`}
              />
              <Label htmlFor={`table-${k}`} className="font-normal">
                {TABLE_TITLE[k]}
                <span className="ml-1 text-xs text-muted-foreground tabular-nums">{tableRows ? `${tableRows.get(k)!.rows.length.toLocaleString()} rows` : ''}</span>
              </Label>
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={exportTables} disabled={busy || !picked.length} data-testid="export-download">
            <Download /> {picked.length > 1 ? `Download ${picked.length} tables (ZIP)` : 'Download CSV'}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setTables(picked.length === TABLE_ORDER.length ? new Set() : new Set(TABLE_ORDER))}>
            {picked.length === TABLE_ORDER.length ? 'Select none' : 'Select all'}
          </Button>
        </div>
      </>
    );
  } else if (item === 'report') {
    panel = (
      <>
        <PanelHead title="HTML report" detail="A single page with no scripts that anyone can open offline or print." />
        <ul className="list-disc space-y-0.5 pl-5 text-sm">
          <li>Overview and the module graph</li>
          <li>Problems and cycles</li>
          <li>Module and package metrics, class quality</li>
          <li>Libraries and dependency-injection summary</li>
        </ul>
        <p className="text-xs text-muted-foreground">Long tables show the first 500 rows; the CSV export has every row.</p>
        <div>
          <Button onClick={exportReport} disabled={busy} data-testid="export-download">
            <Download /> Download report
          </Button>
        </div>
      </>
    );
  } else {
    panel = (
      <>
        <PanelHead title="Analysis (JSON)" detail="Everything CodeBuddy found, plus your filter, rules and thresholds. Open it again from the Home screen." />
        <div>
          <Button
            onClick={() => {
              sources.saveJson();
              setStatus({ kind: 'done', text: 'Saved the analysis.' });
            }}
            data-testid="export-download"
          >
            <Download /> Save analysis as JSON
          </Button>
        </div>
      </>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl" data-testid="export-dialog">
        <DialogHeader>
          <DialogTitle>Export</DialogTitle>
          <DialogDescription>Everything follows the current filter: {sources.filterText}. Nothing leaves your computer: files are saved by your browser.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
          <div role="radiogroup" aria-label="What to export" className="flex flex-col gap-0.5" data-testid="export-items">
            {items.map((i) => {
              const Icon = ICON[i.key];
              return (
                <button
                  key={i.key}
                  type="button"
                  role="radio"
                  aria-checked={item === i.key}
                  onClick={() => setItem(i.key)}
                  className={cn('flex items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', item === i.key && 'bg-muted font-medium')}
                  data-testid={`export-item-${i.key}`}
                >
                  <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block">{i.label}</span>
                    {i.detail && <span className="block truncate text-xs font-normal text-muted-foreground">{i.detail}</span>}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="flex min-w-0 flex-col gap-3" data-testid="export-panel">
            {panel}
            <div aria-live="polite" className="min-h-5 text-sm" data-testid="export-status" data-kind={status?.kind ?? ''}>
              {status?.kind === 'busy' && (
                <span className="flex items-center gap-2 text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" /> {status.text}
                </span>
              )}
              {status?.kind === 'done' && (
                <span className="flex items-start gap-2">
                  <Check className="mt-0.5 size-4 shrink-0 text-emerald-600" /> {status.text}
                </span>
              )}
              {status?.kind === 'error' && <Note tone="error">{status.text}</Note>}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PanelHead({ title, detail, extra }: { title: string; detail: string; extra?: string }) {
  return (
    <div>
      <h3 className="text-sm font-medium">{title}</h3>
      <p className="text-xs text-muted-foreground">{detail}</p>
      {extra && <p className="text-xs text-muted-foreground tabular-nums" data-testid="export-counts">{extra}</p>}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-14 shrink-0 text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function ScalePicker({ scale, onScale }: { scale: number; onScale: (s: number) => void }) {
  return (
    <Field label="Size">
      <ToggleGroup type="single" variant="outline" size="sm" value={String(scale)} onValueChange={(v) => v && onScale(Number(v))} aria-label="PNG size" data-testid="export-scale">
        {[1, 2, 3].map((s) => (
          <ToggleGroupItem key={s} value={String(s)} data-testid={`scale-${s}`}>
            {s}×
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </Field>
  );
}

function Note({ tone, children, testId }: { tone: 'muted' | 'warn' | 'error'; children: React.ReactNode; testId?: string }) {
  return (
    <p
      className={cn(
        'flex items-start gap-2 rounded-md border px-3 py-2 text-xs',
        tone === 'muted' && 'text-muted-foreground',
        tone === 'warn' && 'border-amber-500/40 bg-amber-500/10',
        tone === 'error' && 'border-destructive/40 text-destructive',
      )}
      data-testid={testId}
    >
      {tone !== 'muted' && <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />}
      <span>{children}</span>
    </p>
  );
}
