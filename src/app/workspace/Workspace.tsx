import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleAlert, Crosshair, Download, Ellipsis, FolderOpen, Gauge, Library, Lightbulb, Loader2, Network, RefreshCw, Repeat2, Search, Shapes, Share, Syringe, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Kbd } from '@/components/ui/kbd';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { codeGraph, codeIndex, levelCounts, packageNodeId, shortPackage, type CodeGraphView, type CodeLevel, type CodeScope, type FocusSpec } from '@/core/graph/codeGraph';
import { bindingLabel, diGraph, diIndex, diLevelCounts, diVisibility, type DiLevel, type DiScope } from '@/core/graph/diGraph';
import { SCOPE_LABEL, buildLogicIds, moduleGraph, variantChoices, type GraphFilter } from '@/core/graph/moduleGraph';
import type { ProjectModel } from '@/core/model';
import { snapshotFileName } from '@/core/snapshot';
import { allProblems, insightsOf } from '@/core/analysis/insights';
import type { Cycle } from '@/core/analysis/cycles';
import type { ModuleMetrics } from '@/core/analysis/metrics';
import type { ArchRule } from '@/core/analysis/rules';
import type { DiagnosticLink } from '@/core/model';
import { InsightsView, type InsightsState } from '@/app/insights/InsightsView';
import { QualityView } from '@/app/quality/QualityView';
import { QualityInspector } from '@/app/quality/QualityInspector';
import { ThresholdsDialog } from '@/app/quality/ThresholdsDialog';
import { DEFAULT_QUALITY_STATE, type QualityState } from '@/app/quality/qualityModel';
import { overridesOf, withOverrides, type Thresholds } from '@/core/quality/levels';
import { RAMP_STEPS } from '@/app/graph/palette';
import { ModuleGraphCanvas } from '@/app/graph/ModuleGraphCanvas';
import { DEFAULT_LAYOUT, type LayoutOptions } from '@/app/graph/layout';
import { codeColor, codeDrawGraph, diDrawGraph, moduleColor, moduleColorKeys, moduleDrawGraph } from '@/app/graph/drawGraphs';
import { diColor } from '@/app/di/diStyle';
import { ExportDialog, type ExportSources } from '@/app/export/ExportDialog';
import { downloadBlob } from '@/app/export/files';
import { codeLegend, diLegend, moduleLegend } from '@/app/export/paint';
import type { TableData } from '@/app/export/tables';
import { buildHierarchy, colorByLabel, findNode } from '@/app/quality/qualityModel';
import { CodeTree } from '@/app/code/CodeTree';
import { CodeView, LEVEL_LABEL } from '@/app/code/CodeView';
import { DiTree } from '@/app/di/DiTree';
import { DiView, DI_LEVEL_LABEL } from '@/app/di/DiView';
import type { DiNav } from '@/app/di/DiInspector';
import { CommandPalette, type WorkspaceView } from './CommandPalette';
import { FilterPopover } from './FilterPopover';
import { GraphLegend, type MetricLegend } from './GraphLegend';
import { Inspector, type Selection } from './Inspector';
import { LibrariesView } from './LibrariesView';
import { ModuleTree } from './ModuleTree';
import { ProblemsView } from './ProblemsView';
import { useDerived } from './useDerived';
import type { AnalysisSession } from '@/app/analysis/session';

type Focus = FocusSpec;
type GraphViewKey = 'modules' | 'code' | 'di';

/** Module metrics the module graph can be coloured by. */
type ColorBy = 'kind' | 'fanIn' | 'fanOut' | 'instability' | 'depth' | 'dependents' | 'lines';
const COLOR_BY_LABEL: Record<ColorBy, string> = {
  kind: 'Module kind',
  fanIn: 'Fan-in',
  fanOut: 'Fan-out',
  instability: 'Instability',
  depth: 'Depth',
  dependents: 'Modules affected',
  lines: 'Lines of code',
};

const EMPTY_CODE: CodeGraphView = { nodes: [], links: [], groups: [] };
const EMPTY_COUNTS: Record<CodeLevel, number> = { package: 0, file: 0, class: 0 };
const EMPTY_DI_COUNTS: Record<DiLevel, number> = { containers: 0, bindings: 0 };
const EMPTY_SET = new Set<number>();

/** A cycle drawn on its own: only its members are shown. */
interface CycleView {
  level: Cycle['level'];
  nodes: Set<string>;
  label: string;
}

interface Props {
  model: ProjectModel;
  /** The worker holding this model: class metrics, quality checks, rules and saving are worked out there. */
  session: AnalysisSession;
  initialFilter: GraphFilter;
  /** Architecture rules (kept by the app, so they survive a re-scan). */
  rules: ArchRule[];
  onRulesChange: (rules: ArchRule[]) => void;
  /** Edited quality thresholds (only those that differ from the defaults), kept by the app like rules. */
  thresholds: Partial<Thresholds>;
  onThresholdsChange: (t: Partial<Thresholds>) => void;
  /** Where the model came from, for the status bar. */
  origin: string;
  onRescan?: (filter: GraphFilter) => void;
  onClose: () => void;
  onAbout: () => void;
}

export function Workspace({ model, session, initialFilter, rules, onRulesChange, thresholds, onThresholdsChange, origin, onRescan, onClose, onAbout }: Props) {
  const [view, setView] = useState<WorkspaceView>('modules');
  const [filter, setFilter] = useState(initialFilter);
  const [selection, setSelection] = useState<Selection>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [codeLevel, setCodeLevel] = useState<CodeLevel>('package');
  const [codeScope, setCodeScope] = useState<CodeScope | undefined>(undefined);
  const [codeFocus, setCodeFocus] = useState<Focus | null>(null);
  const [diLevel, setDiLevel] = useState<DiLevel>('containers');
  const [diScope, setDiScope] = useState<DiScope | undefined>(undefined);
  const [diFocus, setDiFocus] = useState<Focus | null>(null);
  const [insightsState, setInsightsState] = useState<InsightsState>({ section: 'cycles', cycleLevel: 'module', metricsLevel: 'modules' });
  const [cycleView, setCycleView] = useState<CycleView | null>(null);
  const [colorBy, setColorBy] = useState<ColorBy>('kind');
  const [qualityState, setQualityState] = useState<QualityState>(DEFAULT_QUALITY_STATE);
  const [thresholdsOpen, setThresholdsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  // Direction and grouping of each graph, kept here so exports are laid out like the screen.
  const [layouts, setLayouts] = useState<Record<GraphViewKey, LayoutOptions>>({ modules: DEFAULT_LAYOUT, code: DEFAULT_LAYOUT, di: DEFAULT_LAYOUT });
  const layoutOf = useCallback((k: GraphViewKey) => ({ layout: layouts[k], onLayout: (l: LayoutOptions) => setLayouts((all) => ({ ...all, [k]: l })) }), [layouts]);

  // Worked out in the analysis worker when the model was made (so this is a cache hit).
  const insights = useMemo(() => insightsOf(model), [model]);
  const limits = useMemo(() => withOverrides(thresholds), [thresholds]);
  // Class metrics, levels, quality problems and rule results come from the session worker; until the first answer
  // they are empty and `derived.ready` is false, and while a newer one is on its way `derived.updating` is true.
  const derived = useDerived(session, filter, rules, thresholds);
  const { quality, levels: qualityLevels, ruleResults, qualityIssues } = derived;
  const problems = useMemo(() => allProblems(model, ruleResults, qualityIssues), [model, ruleResults, qualityIssues]);
  const modulePaths = useMemo(() => new Map(model.modules.map((m) => [m.id, m.build ? `${m.build} ${m.path}` : m.path])), [model]);
  const modulePath = useCallback((id: string) => modulePaths.get(id) ?? id, [modulePaths]);
  // Top-level class index → its quality unit, for the Code tab's class inspector.
  const topUnits = useMemo(() => new Map(quality.rows.filter((r) => r.u.parent < 0).map((r) => [r.u.cls, r.unit])), [quality]);
  const topUnitLevels = useCallback(
    (ci: number) => {
      const unit = topUnits.get(ci);
      const levels = unit === undefined ? undefined : qualityLevels.get(unit);
      return unit === undefined || !levels ? undefined : { unit, levels };
    },
    [topUnits, qualityLevels],
  );

  const choices = useMemo(() => variantChoices(model), [model]);
  const moduleCycle = cycleView?.level === 'module' ? cycleView.nodes : undefined;
  const codeCycle = cycleView && cycleView.level !== 'module' && view === 'code' && codeLevel === cycleView.level ? cycleView.nodes : undefined;
  const graph = useMemo(() => moduleGraph(model, filter, focus ?? undefined, moduleCycle), [model, filter, focus, moduleCycle]);
  const links = useMemo(() => new Map(graph.links.map((l) => [l.id, l])), [graph]);
  // The code graph, its level counts and the DI counts are only built while something shows them: on 50k classes
  // each takes tens of milliseconds, too much to redo on every filter change for a tab that isn't open.
  const needCode = view === 'code' || selection?.type === 'code-link';
  const makeCode = useCallback(
    () => codeGraph(model, filter, codeLevel, codeCycle ? undefined : codeScope, codeCycle ? undefined : (codeFocus ?? undefined), codeCycle),
    [model, filter, codeLevel, codeScope, codeFocus, codeCycle],
  );
  const code = useMemo(() => (needCode ? makeCode() : EMPTY_CODE), [needCode, makeCode]);
  const codeNow = code;
  // Arrows that form cycles, by the link ids each graph uses.
  const cycleLinks = useMemo(() => {
    const ids = (cs: Cycle[], id: (from: string, to: string) => string) => new Set(cs.flatMap((c) => c.edges.map((e) => id(e.from, e.to))));
    return {
      module: ids(insights.cycles.modules, (a, b) => `l:${a}->${b}`),
      package: ids(insights.cycles.packages, (a, b) => `${a}->${b}`),
      class: ids(insights.cycles.classes, (a, b) => `${a}->${b}`),
    };
  }, [insights]);
  const metricSteps = useMemo(() => moduleSteps(insights.metrics.modules, colorBy), [insights, colorBy]);
  const codeLinks = useMemo(() => new Map(code.links.map((l) => [l.id, l])), [code]);
  const counts = useMemo(() => (view === 'code' ? levelCounts(model, filter) : EMPTY_COUNTS), [view, model, filter]);
  // The DI graph is only built while its tab is open.
  const di = useMemo(
    () => (view === 'di' ? diGraph(model, filter, diLevel, diFocus ? undefined : diScope, diFocus ?? undefined) : { nodes: [], links: [], groups: [] }),
    [view, model, filter, diLevel, diScope, diFocus],
  );
  const diLinks = useMemo(() => new Map(di.links.map((l) => [l.id, l])), [di]);
  const diCounts = useMemo(() => (view === 'di' ? diLevelCounts(model, filter) : EMPTY_DI_COUNTS), [view, model, filter]);
  // Which bindings the filter shows, for the DI and class inspectors.
  const needDiVisible = view === 'di' || selection?.type === 'di' || selection?.type === 'di-link' || selection?.type === 'code';
  const diVisible = useMemo(() => (needDiVisible ? diVisibility(model, filter).bindings : EMPTY_SET), [needDiVisible, model, filter]);
  const problemCount = problems.filter((d) => d.severity !== 'info').length;

  const codeLabel = useCallback(
    (id: string) => {
      const n = code.nodes.find((x) => x.id === id);
      if (n) return n.label;
      const idx = codeIndex(model);
      if (!idx) return id;
      if (id.startsWith('c:')) return idx.code.classes[Number(id.slice(2))]?.name ?? id;
      if (id.startsWith('f:')) {
        const p = idx.code.files[Number(id.slice(2))]?.path ?? id;
        return p.slice(p.lastIndexOf('/') + 1);
      }
      if (id.startsWith('p:')) return shortPackage(idx, id.slice(id.indexOf('|') + 1));
      return id.slice(2) || 'Unknown package';
    },
    [code, model],
  );

  const diLabel = useCallback(
    (id: string) => {
      const n = di.nodes.find((x) => x.id === id);
      if (n) return n.label;
      const idx = diIndex(model);
      if (!idx) return id;
      if (id.startsWith('b:')) {
        const b = idx.di.bindings[Number(id.slice(2))];
        return b ? bindingLabel(b) : id;
      }
      if (id.startsWith('c:')) return idx.container.get(id.slice(2))?.name ?? id;
      if (id.startsWith('n:')) return id.slice(id.indexOf(':', 2) + 1);
      return id.slice(2);
    },
    [di, model],
  );

  const exportSnapshot = useCallback(() => {
    // Written in the worker: turning a large model into JSON would hold up the page.
    session
      .saveSnapshot(filter, rules, thresholds)
      .then((json) => downloadBlob(snapshotFileName(model), new Blob([json], { type: 'application/json' })))
      .catch((e: unknown) => toast.error('Could not save the analysis', { description: e instanceof Error ? e.message : String(e) }));
  }, [session, model, filter, rules, thresholds]);

  // What the Export dialog can save: each view as it is now. Graphs are only built when picked in the dialog.
  const exportSources = useMemo<ExportSources>(() => {
    const filterText = describeFilter(filter);
    const focusText = (f: Focus, label: string) => `focus: ${label}, ${f.depth} step${f.depth === 1 ? '' : 's'}${f.direction === 'both' ? '' : ` (${f.direction})`}`;
    const moduleMarked = filter.showCycles || moduleCycle ? cycleLinks.module : undefined;
    const codeMarked = filter.showCycles || codeCycle ? (codeLevel === 'package' ? cycleLinks.package : codeLevel === 'class' ? cycleLinks.class : undefined) : undefined;
    const modulesDetail = moduleCycle ? `cycle: ${cycleView!.label}` : focus ? focusText(focus, model.modules.find((m) => m.id === focus.id)?.path ?? focus.id) : 'All modules';
    const codeScopeText = !codeFocus && codeScope ? ` · ${modulePath(codeScope.module)}${codeScope.package !== undefined ? ` › ${codeScope.package || '(default package)'}` : ''}` : '';
    const codeDetail = `${LEVEL_LABEL[codeLevel]}${codeCycle ? ` · cycle: ${cycleView!.label}` : codeFocus ? ` · ${focusText(codeFocus, codeLabel(codeFocus.id))}` : codeScopeText}`;
    const diScopeNow = diFocus || diLevel === 'containers' ? undefined : diScope;
    const diDetail = `${DI_LEVEL_LABEL[diLevel]}${diFocus ? ` · ${focusText(diFocus, diLabel(diFocus.id))}` : diScopeNow ? ` · ${diIndex(model)?.container.get(diScopeNow.container)?.name ?? diScopeNow.container}` : ''}`;
    const mapKindLabel = qualityState.map === 'treemap' ? 'Treemap' : qualityState.map === 'sunburst' ? 'Sunburst' : 'Circle packing';
    const tableData = (): TableData => ({ model, insights, quality, levels: qualityLevels, problems, filter, choices, modulePath });
    return {
      project: model.name,
      filterText,
      graphs: [
        {
          key: 'modules',
          title: 'Module graph',
          detail: modulesDetail,
          stem: 'modules',
          prepare: () => {
            if (!graph.modules.length) return { empty: 'No modules to show with the current filters.', nodes: 0, links: 0 };
            const metric = colorBy === 'kind' ? undefined : metricSteps.legend;
            return {
              input: {
                graph: moduleDrawGraph(graph),
                colorOf: moduleColor,
                colorKeys: moduleColorKeys(graph, colorBy === 'kind' ? undefined : metricSteps.steps),
                marked: moduleMarked,
                layout: layouts.modules,
                legend: moduleLegend(graph, metric, !!moduleMarked && graph.links.some((l) => moduleMarked.has(l.id))),
              },
              nodes: graph.modules.length,
              links: graph.links.length,
            };
          },
        },
        {
          key: 'code',
          title: 'Code graph',
          detail: codeDetail,
          stem: `code-${LEVEL_LABEL[codeLevel].toLowerCase()}`,
          prepare: () => {
            if (!model.code) return { empty: 'This saved analysis has no code analysis. Open the project folder again.', nodes: 0, links: 0 };
            const code = needCode ? codeNow : makeCode();
            if (code.tooLarge) return { empty: `${code.tooLarge.toLocaleString()} ${LEVEL_LABEL[codeLevel].toLowerCase()} are too many to draw. Narrow the Code view to a module or package, or focus on a node, then export.`, nodes: 0, links: 0 };
            if (!code.nodes.length) return { empty: 'Nothing to show with the current filters.', nodes: 0, links: 0 };
            return {
              input: { graph: codeDrawGraph(model, code, codeLevel), colorOf: codeColor, marked: codeMarked, layout: layouts.code, legend: codeLegend(code, model, !!codeMarked && code.links.some((l) => codeMarked.has(l.id))) },
              nodes: code.nodes.length,
              links: code.links.length,
            };
          },
        },
        {
          key: 'di',
          title: 'DI graph',
          detail: diDetail,
          stem: `di-${diLevel}`,
          prepare: () => {
            if (!model.di) return { empty: 'This saved analysis has no dependency-injection analysis. Open the project folder again.', nodes: 0, links: 0 };
            const v = view === 'di' ? di : diGraph(model, filter, diLevel, diScopeNow, diFocus ?? undefined);
            if (v.tooLarge) return { empty: `${v.tooLarge.toLocaleString()} ${diLevel} are too many to draw. Narrow the DI view to one container, or focus on a binding, then export.`, nodes: 0, links: 0 };
            if (!v.nodes.length) return { empty: 'No dependency injection matches the current filters.', nodes: 0, links: 0 };
            return { input: { graph: diDrawGraph(v, diLevel), colorOf: diColor, layout: layouts.di, legend: diLegend(v, diLevel) }, nodes: v.nodes.length, links: v.links.length };
          },
        },
      ],
      map: {
        detail: `${mapKindLabel} · colour: ${colorByLabel(qualityState.colorBy)}${qualityState.root !== 'root' ? ' · zoomed in' : ''}`,
        stem: `quality-${qualityState.map}`,
        empty: quality.rows.length ? undefined : 'No class metrics with the current filters (or in this saved analysis).',
        prepare: () => {
          const tree = buildHierarchy(model, quality, qualityLevels, qualityState.colorBy, modulePath);
          return { root: findNode(tree, qualityState.root) ?? tree, kind: qualityState.map, colorBy: qualityState.colorBy };
        },
      },
      tableData,
      reportData: () => {
        const whole = moduleGraph(model, filter);
        const marked = filter.showCycles ? cycleLinks.module : undefined;
        return {
          ...tableData(),
          filterText,
          appVersion: __APP_VERSION__,
          exportedAt: new Date(),
          editedThresholds: Object.keys(thresholds).length > 0,
          moduleGraph: whole.modules.length
            ? { graph: moduleDrawGraph(whole), colorOf: moduleColor, marked, layout: layouts.modules, legend: moduleLegend(whole, undefined, !!marked && whole.links.some((l) => marked.has(l.id))) }
            : undefined,
        };
      },
      saveJson: exportSnapshot,
    };
  }, [model, filter, insights, quality, qualityLevels, problems, choices, modulePath, graph, codeNow, needCode, makeCode, di, view, codeLevel, codeScope, codeFocus, codeCycle, diLevel, diScope, diFocus, focus, moduleCycle, cycleView, cycleLinks, colorBy, metricSteps, layouts, qualityState, thresholds, codeLabel, diLabel, exportSnapshot]);

  const selectQuality = useCallback((unit: number) => {
    setSelection({ type: 'quality', id: String(unit) });
    setView('quality');
  }, []);

  const selectModule = useCallback((id: string) => {
    setSelection({ type: 'module', id });
    setView('modules');
  }, []);

  /** Shows a code node: switches to its level and narrows the view to its package so it is drawn. */
  const openCodeNode = useCallback(
    (id: string) => {
      const idx = codeIndex(model);
      setView('code');
      setSelection({ type: 'code', id });
      if (!idx || id.startsWith('x:')) return;
      // Keep the current focus when the node is already part of it.
      if (codeFocus && code.nodes.some((n) => n.id === id)) return;
      setCodeFocus(null);
      if (id.startsWith('p:')) {
        setCodeLevel('package');
        setCodeScope(undefined);
        return;
      }
      const c = id.startsWith('c:') ? idx.code.classes[Number(id.slice(2))] : idx.code.classes[idx.classesOfFile[Number(id.slice(2))]?.[0] ?? -1];
      const file = id.startsWith('f:') ? idx.code.files[Number(id.slice(2))] : undefined;
      setCodeLevel(id.startsWith('c:') ? 'class' : 'file');
      if (c) setCodeScope({ module: c.module, package: c.package });
      else if (file) setCodeScope({ module: file.module, package: file.package });
    },
    [model, code, codeFocus],
  );

  /** Shows a DI node: switches to the level it lives on and, for a binding, narrows to its container. */
  const openDiNode = useCallback(
    (id: string) => {
      setView('di');
      setSelection({ type: 'di', id });
      if (diFocus && di.nodes.some((n) => n.id === id)) return;
      setDiFocus(null);
      if (id.startsWith('c:')) {
        setDiLevel('containers');
        setDiScope(undefined);
        return;
      }
      setDiLevel('bindings');
      if (id.startsWith('b:')) {
        const b = model.di?.bindings[Number(id.slice(2))];
        setDiScope(b?.container ? { container: b.container } : undefined);
      } else {
        // A missing or framework-provided type: show it with what asks for it.
        setDiScope(undefined);
        setDiFocus({ id, depth: 1, direction: 'both' });
      }
    },
    [model, di, diFocus],
  );

  /** Problems and Insights point into the graphs. */
  const openLink = useCallback(
    (l: DiagnosticLink) => {
      if (l.view === 'module') selectModule(l.id);
      else if (l.view === 'code') openCodeNode(l.id);
      else if (l.view === 'quality') selectQuality(Number(l.id));
      else openDiNode(l.id);
    },
    [selectModule, openCodeNode, openDiNode, selectQuality],
  );

  const showCycle = useCallback(
    (c: Cycle) => {
      setSelection(null);
      setCycleView({ level: c.level, nodes: new Set(c.nodes), label: `${c.nodes.length} ${c.level === 'module' ? 'modules' : c.level === 'package' ? 'packages' : 'classes'}` });
      if (c.level === 'module') {
        setFocus(null);
        setView('modules');
      } else {
        setCodeFocus(null);
        setCodeLevel(c.level);
        setView('code');
      }
    },
    [],
  );

  const diNav = useMemo<DiNav>(
    () => ({
      onNode: openDiNode,
      onScope: (container) => {
        setView('di');
        setDiFocus(null);
        setDiLevel('bindings');
        setDiScope({ container });
      },
      onFocus: (id) => {
        setView('di');
        setDiLevel(id.startsWith('c:') ? 'containers' : 'bindings');
        setDiFocus({ id, depth: 1, direction: 'both' });
        setSelection({ type: 'di', id });
      },
      onClass: (ci) => openCodeNode(`c:${ci}`),
      onModule: (id) => {
        setSelection({ type: 'module', id });
        setView('modules');
      },
      visible: diVisible,
    }),
    [openDiNode, openCodeNode, diVisible],
  );

  const changeDiLevel = useCallback(
    (l: DiLevel) => {
      setDiLevel(l);
      setDiFocus(null);
      if (selection?.type === 'di-link' || (selection?.type === 'di' && (l === 'containers') !== selection.id.startsWith('c:'))) setSelection(null);
    },
    [selection],
  );

  const showModuleCode = useCallback((moduleId: string) => {
    setView('code');
    setCodeFocus(null);
    setCodeScope({ module: moduleId });
    setSelection({ type: 'module', id: moduleId });
  }, []);

  const changeLevel = useCallback(
    (l: CodeLevel) => {
      setCodeLevel(l);
      // A focused node belongs to one level; carry the focus over only when it maps cleanly.
      setCodeFocus(null);
      setCycleView((c) => (c && c.level !== 'module' ? null : c));
      if (selection?.type === 'code' || selection?.type === 'code-link') setSelection(null);
    },
    [selection],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.closest('[role="dialog"],[role="listbox"],[role="menu"]'))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '1') setView('modules');
      else if (e.key === '2') setView('code');
      else if (e.key === '3') setView('di');
      else if (e.key === '4') setView('libraries');
      else if (e.key === '5') setView('insights');
      else if (e.key === '6') setView('quality');
      else if (e.key === '7') setView('problems');
      else if (e.key === 'Escape') {
        if (cycleView && (view === 'modules' || view === 'code')) setCycleView(null);
        else if (view === 'code' && codeFocus) setCodeFocus(null);
        else if (view === 'di' && diFocus) setDiFocus(null);
        else if (view === 'modules' && focus) setFocus(null);
        else setSelection(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focus, codeFocus, diFocus, view, cycleView]);

  // "Modules" means project modules everywhere in the UI: not root projects, not build-logic builds.
  const logic = useMemo(() => buildLogicIds(model), [model]);
  const projectModules = model.modules.filter((m) => m.kind !== 'root' && !logic.has(m.id)).length;
  const logicModules = model.modules.filter((m) => m.kind !== 'root' && logic.has(m.id)).length;
  const moduleEdges = model.edges.filter((e) => e.target === 'module').length;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="workspace">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b px-3">
        <div className="flex min-w-0 items-center gap-2">
          <h1 className="truncate text-sm font-semibold" data-testid="project-name">
            {model.name}
          </h1>
          <Badge variant="secondary" className="font-mono tabular-nums">
            {projectModules} modules
          </Badge>
        </div>
        {/* These tabs switch the view below; there are no tab panels for them to point at. */}
        <Tabs value={view} onValueChange={(v) => setView(v as WorkspaceView)}>
          <TabsList>
            <TabsTrigger aria-controls={undefined} value="modules" data-testid="tab-modules">
              <Network /> Modules
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="code" data-testid="tab-code">
              <Shapes /> Code
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="di" data-testid="tab-di">
              <Syringe /> DI
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="libraries" data-testid="tab-libraries">
              <Library /> Libraries
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="insights" data-testid="tab-insights">
              <Lightbulb /> Insights
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="quality" data-testid="tab-quality">
              <Gauge /> Quality
            </TabsTrigger>
            <TabsTrigger aria-controls={undefined} value="problems" data-testid="tab-problems">
              <CircleAlert /> Problems
              {problemCount > 0 && (
                <Badge variant="destructive" className="ml-0.5 h-4 px-1 font-mono text-[10px]">
                  {problemCount}
                </Badge>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="flex-1" />
        <Button variant="outline" size="sm" className="hidden w-56 justify-start text-muted-foreground md:flex" onClick={() => setPaletteOpen(true)}>
          <Search data-icon="inline-start" />
          Search
          <Kbd className="ml-auto">{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} K</Kbd>
        </Button>
        <FilterPopover filter={filter} onChange={setFilter} choices={choices} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label="Project actions" data-testid="project-actions">
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={() => setExportOpen(true)} data-testid="open-export">
              <Share /> Export…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={exportSnapshot} data-testid="export-snapshot">
              <Download /> Save analysis as JSON
            </DropdownMenuItem>
            {onRescan && (
              <DropdownMenuItem onSelect={() => onRescan(filter)}>
                <RefreshCw /> Re-scan folder
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onClose}>
              <FolderOpen /> Open another project
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
        <ResizablePanel defaultSize="20" minSize="180px" maxSize="40">
          {view === 'code' ? (
            <CodeTree
              model={model}
              level={codeLevel}
              selectedId={selection?.type === 'code' ? selection.id : undefined}
              onModule={(id) => {
                setCodeFocus(null);
                setCodeScope({ module: id });
              }}
              onPackage={(module, pkg) => {
                setCodeFocus(null);
                if (codeLevel === 'package') {
                  setCodeScope(undefined);
                  setSelection({ type: 'code', id: packageNodeId(module, pkg) });
                } else setCodeScope({ module, package: pkg });
              }}
              onNode={openCodeNode}
            />
          ) : view === 'di' ? (
            <DiTree
              model={model}
              filter={filter}
              selectedId={selection?.type === 'di' ? selection.id : undefined}
              onContainer={(id) => {
                setDiFocus(null);
                setSelection({ type: 'di', id: `c:${id}` });
                if (diLevel === 'bindings') setDiScope({ container: id });
              }}
              onBinding={(i) => openDiNode(`b:${i}`)}
            />
          ) : (
            <ModuleTree model={model} selectedId={selection?.type === 'module' ? selection.id : undefined} onSelect={selectModule} />
          )}
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="54" minSize="30">
          <main className="relative size-full min-w-0">
            {view === 'modules' && (
              <>
                {graph.modules.length ? (
                  <ModuleGraphCanvas
                    view={graph}
                    selection={selection?.type === 'module' || selection?.type === 'link' ? selection : null}
                    onSelect={setSelection}
                    onFocus={(id) => {
                      setCycleView(null);
                      setFocus({ id, depth: 1, direction: 'both' });
                    }}
                    marked={filter.showCycles || moduleCycle ? cycleLinks.module : undefined}
                    steps={colorBy === 'kind' ? undefined : metricSteps.steps}
                    {...layoutOf('modules')}
                  />
                ) : (
                  <div className="flex size-full items-center justify-center p-8 text-center text-sm text-muted-foreground">No modules to show with the current filters.</div>
                )}
                {moduleCycle ? (
                  <CycleBar label={cycleView!.label} onClose={() => setCycleView(null)} />
                ) : (
                  focus && <FocusBar focus={focus} onChange={setFocus} label={model.modules.find((m) => m.id === focus.id)?.path ?? focus.id} />
                )}
                <ColorBySelect value={colorBy} onChange={setColorBy} />
                <GraphLegend
                  modules={graph.modules}
                  cycles={(filter.showCycles || !!moduleCycle) && graph.links.some((l) => cycleLinks.module.has(l.id))}
                  metric={colorBy === 'kind' ? undefined : metricSteps.legend}
                />
              </>
            )}
            {view === 'code' && (
              <CodeView
                model={model}
                view={code}
                level={codeLevel}
                counts={counts}
                onLevel={changeLevel}
                scope={codeFocus ? undefined : codeScope}
                onScope={setCodeScope}
                selection={selection}
                onSelect={setSelection}
                onFocus={(id) => {
                  setCycleView(null);
                  setCodeFocus({ id, depth: 1, direction: 'both' });
                }}
                marked={filter.showCycles || codeCycle ? (codeLevel === 'package' ? cycleLinks.package : codeLevel === 'class' ? cycleLinks.class : undefined) : undefined}
                {...layoutOf('code')}
              >
                {codeCycle ? (
                  <CycleBar label={cycleView!.label} onClose={() => setCycleView(null)} />
                ) : (
                  codeFocus && <FocusBar focus={codeFocus} onChange={setCodeFocus} label={codeLabel(codeFocus.id)} />
                )}
              </CodeView>
            )}
            {view === 'di' && (
              <DiView
                model={model}
                view={di}
                level={diLevel}
                counts={diCounts}
                onLevel={changeDiLevel}
                scope={diFocus || diLevel === 'containers' ? undefined : diScope}
                onScope={setDiScope}
                selection={selection}
                onSelect={setSelection}
                onFocus={diNav.onFocus}
                {...layoutOf('di')}
              >
                {diFocus && <FocusBar focus={diFocus} onChange={setDiFocus} label={diLabel(diFocus.id)} />}
              </DiView>
            )}
            {view === 'libraries' && (
              <LibrariesView model={model} selectedId={selection?.type === 'library' ? selection.id : undefined} showBuildLogic={filter.showBuildLogic} onSelect={(id) => setSelection({ type: 'library', id })} />
            )}
            {view === 'insights' && (
              <InsightsView
                model={model}
                insights={insights}
                rules={rules}
                results={ruleResults}
                state={insightsState}
                onState={setInsightsState}
                onRulesChange={onRulesChange}
                selectedId={selection?.type === 'module' || selection?.type === 'code' ? selection.id : undefined}
                onSelectModule={(id) => setSelection({ type: 'module', id })}
                onSelectCode={(id) => setSelection({ type: 'code', id })}
                onShowCycle={showCycle}
                onLink={openLink}
                onShowProblems={() => setView('problems')}
              />
            )}
            {view === 'quality' && (
              <QualityView
                model={model}
                loading={!derived.ready}
                report={quality}
                levels={qualityLevels}
                thresholds={limits}
                state={qualityState}
                onState={setQualityState}
                selectedUnit={selection?.type === 'quality' ? Number(selection.id) : undefined}
                onSelect={(unit) => setSelection({ type: 'quality', id: String(unit) })}
                onThresholds={() => setThresholdsOpen(true)}
                modulePath={modulePath}
              />
            )}
            {view === 'problems' && <ProblemsView problems={problems} loading={!derived.ready} onSelectModule={selectModule} onLink={openLink} />}
          </main>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="26" minSize="240px" maxSize="50">
          <Inspector
            model={model}
            selection={selection}
            links={links}
            codeLinks={codeLinks}
            codeLabel={codeLabel}
            codeNav={{
              onNode: openCodeNode,
              onModule: selectModule,
              onFocus: (id) => {
                setView('code');
                if (id.startsWith('c:')) setCodeLevel('class');
                else if (id.startsWith('f:')) setCodeLevel('file');
                else if (id.startsWith('p:')) setCodeLevel('package');
                setCodeFocus({ id, depth: 1, direction: 'both' });
                setSelection({ type: 'code', id });
              },
              di: { onNode: openDiNode, visible: diVisible },
              quality: { of: (ci) => topUnitLevels(ci), open: selectQuality },
            }}
            diLinks={diLinks}
            diLabel={diLabel}
            diNav={diNav}
            onSelect={(s) => (s?.type === 'module' ? selectModule(s.id) : setSelection(s))}
            onFocus={(id) => {
              setFocus({ id, depth: 1, direction: 'both' });
              setView('modules');
            }}
            onShowCode={showModuleCode}
            onClose={() => setSelection(null)}
            renderQuality={(unit) => (
              <QualityInspector
                key={unit}
                model={model}
                unit={unit}
                report={quality}
                levels={qualityLevels}
                thresholds={limits}
                onSelect={(u) => setSelection({ type: 'quality', id: String(u) })}
                onOpenCode={(ci) => openCodeNode(`c:${ci}`)}
                onModule={selectModule}
              />
            )}
          />
        </ResizablePanel>
      </ResizablePanelGroup>

      <footer
        className="flex h-7 shrink-0 items-center gap-4 overflow-hidden border-t px-3 font-mono text-[11px] whitespace-nowrap text-muted-foreground tabular-nums [&>*]:shrink-0"
        data-testid="status-bar"
      >
        <span>{projectModules} modules</span>
        {logicModules > 0 && <span>{logicModules} build-logic modules</span>}
        <span>{moduleEdges} module dependencies</span>
        <span>{model.libraries.length} libraries</span>
        <span>{model.conventions.length} convention plugins</span>
        {model.code && (
          <span>
            {model.code.files.length.toLocaleString()} source files · {model.code.classes.filter((c) => c.file >= 0).length.toLocaleString()} classes
          </span>
        )}
        {model.di && (model.di.bindings.length > 0 || model.di.containers.length > 0) && (
          <span data-testid="status-di">
            {model.di.stats.providers.toLocaleString()} DI bindings
            {model.di.stats.unresolved > 0 && ` · ${model.di.stats.unresolved.toLocaleString()} without a provider`}
          </span>
        )}
        {insights.cycles.modules.length + insights.cycles.packages.length > 0 && (
          <button type="button" className="hover:text-foreground" data-testid="status-cycles" onClick={() => (setInsightsState((st) => ({ ...st, section: 'cycles' })), setView('insights'))}>
            {insights.cycles.modules.length > 0 && `${insights.cycles.modules.length} module cycle${insights.cycles.modules.length === 1 ? '' : 's'} · `}
            {insights.cycles.packages.length} package cycle{insights.cycles.packages.length === 1 ? '' : 's'}
          </button>
        )}
        {(!derived.ready || derived.updating) && (
          <span className="flex items-center gap-1" role="status" data-testid="status-updating">
            <Loader2 className="size-3 animate-spin" aria-hidden /> {derived.ready ? 'Updating…' : 'Measuring classes…'}
          </span>
        )}
        <span className="ml-auto min-w-0 !shrink truncate" title={origin}>
          {origin}
        </span>
      </footer>

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        model={model}
        onModule={selectModule}
        onLibrary={(id) => {
          setSelection({ type: 'library', id });
          setView('libraries');
        }}
        onClass={openCodeNode}
        onDi={openDiNode}
        onView={setView}
        onExport={exportSnapshot}
        onExportDialog={() => setExportOpen(true)}
        onAbout={onAbout}
        onThresholds={() => setThresholdsOpen(true)}
      />
      <ExportDialog
        open={exportOpen}
        onOpenChange={setExportOpen}
        sources={exportSources}
        initial={view === 'modules' || view === 'code' || view === 'di' ? view : view === 'quality' ? 'map' : view === 'problems' || view === 'insights' || view === 'libraries' ? 'tables' : 'report'}
      />
      <ThresholdsDialog open={thresholdsOpen} onOpenChange={setThresholdsOpen} thresholds={limits} onChange={(t) => onThresholdsChange(overridesOf(t))} />
    </div>
  );
}

function FocusBar({ focus, onChange, label }: { focus: Focus; onChange: (f: Focus | null) => void; label: string }) {
  return (
    <div className="absolute top-3 left-3 flex items-center gap-2 rounded-lg border bg-card px-2 py-1.5 text-xs shadow-sm" data-testid="focus-bar">
      <Crosshair className="size-3.5 text-muted-foreground" />
      <span className="max-w-48 truncate font-mono font-medium">{label}</span>
      <Select value={focus.direction} onValueChange={(v) => onChange({ ...focus, direction: v as Focus['direction'] })}>
        <SelectTrigger size="sm" className="h-7 w-36" aria-label="Direction">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="both">Both directions</SelectItem>
          <SelectItem value="dependencies">Depends on</SelectItem>
          <SelectItem value="dependents">Used by</SelectItem>
        </SelectContent>
      </Select>
      <Select value={String(focus.depth)} onValueChange={(v) => onChange({ ...focus, depth: Number(v) })}>
        <SelectTrigger size="sm" className="h-7 w-24" aria-label="Depth">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="1">1 step</SelectItem>
          <SelectItem value="2">2 steps</SelectItem>
          <SelectItem value="3">3 steps</SelectItem>
          <SelectItem value="99">All</SelectItem>
        </SelectContent>
      </Select>
      <Button variant="ghost" size="icon-xs" aria-label="Clear focus" onClick={() => onChange(null)}>
        <X />
      </Button>
    </div>
  );
}

function CycleBar({ label, onClose }: { label: string; onClose: () => void }) {
  return (
    <div className="absolute top-3 left-3 flex items-center gap-2 rounded-lg border bg-card px-2 py-1.5 text-xs shadow-sm" data-testid="cycle-bar">
      <Repeat2 className="size-3.5 text-destructive" />
      <span className="font-medium">Cycle of {label}</span>
      <Button variant="ghost" size="icon-xs" aria-label="Show everything" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}

function ColorBySelect({ value, onChange }: { value: ColorBy; onChange: (v: ColorBy) => void }) {
  return (
    <div className="absolute top-3 right-14 flex items-center gap-2 rounded-lg border bg-card px-2 py-1 text-xs shadow-sm">
      <span className="text-muted-foreground">Colour</span>
      <Select value={value} onValueChange={(v) => onChange(v as ColorBy)}>
        <SelectTrigger size="sm" className="h-7 w-40" aria-label="Colour modules by" data-testid="color-by">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(COLOR_BY_LABEL) as ColorBy[]).map((k) => (
            <SelectItem key={k} value={k}>
              {COLOR_BY_LABEL[k]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** The filter in words, for exports. */
function describeFilter(f: GraphFilter): string {
  const parts = [f.scopes.map((s) => SCOPE_LABEL[s]).join(', ') || 'No source sets', f.flavor ? `flavor ${f.flavor}` : 'all flavors', f.buildType ? `build type ${f.buildType}` : 'all build types'];
  if (f.showBuildLogic) parts.push('build logic included');
  if (!f.showInferred) parts.push('conditional dependencies hidden');
  return parts.join(' · ');
}

/** Splits a module metric into RAMP_STEPS equal steps between its lowest and highest value. */
function moduleSteps(rows: ModuleMetrics[], by: ColorBy): { steps: Map<string, number | undefined>; legend?: MetricLegend } {
  const steps = new Map<string, number | undefined>();
  if (by === 'kind') return { steps };
  const val = (m: ModuleMetrics) => m[by];
  const vals = rows.map(val).filter((v): v is number => v !== undefined);
  // Instability is a ratio with fixed ends; the others run from the project's lowest to its highest value.
  const lo = by === 'instability' ? 0 : Math.min(...vals, 0);
  const hi = by === 'instability' ? 1 : Math.max(...vals, 0);
  for (const m of rows) {
    const v = val(m);
    steps.set(m.id, v === undefined ? undefined : hi === lo ? 0 : Math.min(RAMP_STEPS - 1, Math.floor(((v - lo) / (hi - lo)) * RAMP_STEPS)));
  }
  const fmt = (v: number) => (by === 'instability' ? v.toFixed(1) : v.toLocaleString());
  return {
    steps,
    legend: {
      label: COLOR_BY_LABEL[by].toLowerCase(),
      low: fmt(lo),
      high: fmt(hi),
      ...(by === 'instability' && vals.length < rows.length ? { missing: 'No dependencies either way' } : {}),
    },
  };
}
