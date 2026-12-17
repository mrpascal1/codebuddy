import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { parseRules, previewRule, RULE_KIND_LABEL, STANDARD_LIBRARY, type ArchRule, type Layer, type RuleKind } from '@/core/analysis/rules';
import type { Scope } from '@/core/gradle/config';
import { SCOPE_LABEL } from '@/core/graph/moduleGraph';
import type { ProjectModel, Severity } from '@/core/model';

const SEVERITY_LABEL: Record<Severity, string> = { error: 'Error', warning: 'Warning', info: 'Note' };
const SCOPES: Scope[] = ['main', 'test', 'androidTest', 'testFixtures'];

const HELP: Record<RuleKind, { from: string; to: string; fromPh: string; toPh: string }> = {
  'module-deps': {
    from: 'Modules the rule applies to',
    to: 'Modules they depend on',
    fromPh: ':feature:**',
    toPh: ':feature:**',
  },
  'module-libraries': {
    from: 'Modules the rule applies to',
    to: 'Libraries (group:name)',
    fromPh: ':feature:**',
    toPh: 'com.squareup.retrofit2:*',
  },
  imports: {
    from: 'Packages or classes the rule applies to',
    to: 'Packages or classes they use',
    fromPh: '**.domain.**',
    toPh: 'android.**',
  },
  layers: { from: '', to: '', fromPh: '', toPh: '' },
};

const lines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

/** Blank rule of a kind, for "New rule". */
export function blankRule(kind: RuleKind, id: string): ArchRule {
  const base = { id, name: '', enabled: true, severity: 'error' as Severity, scopes: ['main'] as Scope[] };
  if (kind === 'layers') return { ...base, kind, layers: [{ name: 'top', modules: [] }, { name: 'bottom', modules: [] }], sameLayer: 'allow' };
  return { ...base, kind, from: [], mode: 'deny', to: [] };
}

interface Props {
  model: ProjectModel;
  /** The rule being edited (a copy); undefined closes the dialog. */
  rule: ArchRule | undefined;
  isNew: boolean;
  onSave: (r: ArchRule) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
}

/** Form for one rule, with a live count of what each pattern list matches in this project. */
export function RuleEditor({ model, rule, isNew, onSave, onDelete, onClose }: Props) {
  return (
    <Dialog open={!!rule} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl" data-testid="rule-editor">
        {rule && <RuleForm key={rule.id} model={model} initial={rule} isNew={isNew} onSave={onSave} onDelete={onDelete} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function RuleForm({ model, initial, isNew, onSave, onDelete, onClose }: { model: ProjectModel; initial: ArchRule; isNew: boolean } & Omit<Props, 'model' | 'rule' | 'isNew'>) {
  const [r, setR] = useState<ArchRule>(initial);
  // Pattern lists are edited as text (one per line) and read back on save.
  const [fromText, setFromText] = useState(r.kind === 'layers' ? '' : r.from.join('\n'));
  const [toText, setToText] = useState(r.kind === 'layers' ? '' : r.to.join('\n'));
  const [layerText, setLayerText] = useState<string[]>(r.kind === 'layers' ? r.layers.map((l) => l.modules.join('\n')) : []);
  const [errors, setErrors] = useState<string[]>([]);

  const current = useMemo<ArchRule>(() => {
    if (r.kind === 'layers') return { ...r, layers: r.layers.map((l, i) => ({ ...l, modules: lines(layerText[i] ?? '') })) };
    return { ...r, from: lines(fromText), to: lines(toText) };
  }, [r, fromText, toText, layerText]);
  const preview = useMemo(() => previewRule(model, current), [model, current]);

  const set = (patch: Partial<ArchRule>) => setR((x) => ({ ...x, ...patch }) as ArchRule);
  const changeKind = (kind: RuleKind) => {
    if (kind === r.kind) return;
    const b = blankRule(kind, r.id);
    setR({ ...b, name: r.name, severity: r.severity, scopes: r.scopes, enabled: r.enabled, ...(r.description ? { description: r.description } : {}) } as ArchRule);
    if (kind === 'layers') setLayerText(['', '']);
  };
  const setLayers = (layers: Layer[], texts: string[]) => {
    set({ layers } as Partial<ArchRule>);
    setLayerText(texts);
  };

  const save = () => {
    const name = current.name.trim() || RULE_KIND_LABEL[current.kind];
    const { rules, errors } = parseRules([{ ...current, name }]);
    if (errors.length) {
      setErrors(errors.map((e) => e.replace(/^Rule 1( \(".*?"\))?: /, '')));
      return;
    }
    onSave({ ...rules[0]!, id: current.id });
  };

  const help = HELP[r.kind];
  return (
    <>
      <DialogHeader>
        <DialogTitle>{isNew ? 'New rule' : 'Edit rule'}</DialogTitle>
        <DialogDescription>
          Patterns: <code className="font-mono">*</code> matches within one part of a name, <code className="font-mono">**</code> any number of parts. Module paths use <code className="font-mono">:</code>, packages <code className="font-mono">.</code>, e.g.{' '}
          <code className="font-mono">:feature:**</code>, <code className="font-mono">**.domain.**</code>.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4">
        <div className="grid gap-2">
          <Label htmlFor="rule-name">Name</Label>
          <Input id="rule-name" value={r.name} placeholder={RULE_KIND_LABEL[r.kind]} onChange={(e) => set({ name: e.target.value })} data-testid="rule-name" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label>Kind</Label>
            <Select value={r.kind} onValueChange={(v) => changeKind(v as RuleKind)}>
              <SelectTrigger className="w-full" data-testid="rule-kind" aria-label="Kind">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(RULE_KIND_LABEL) as RuleKind[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {RULE_KIND_LABEL[k]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Severity in Problems</Label>
            <Select value={r.severity} onValueChange={(v) => set({ severity: v as Severity })}>
              <SelectTrigger className="w-full" aria-label="Severity" data-testid="rule-severity">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(SEVERITY_LABEL) as Severity[]).map((s) => (
                  <SelectItem key={s} value={s}>
                    {SEVERITY_LABEL[s]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">{r.kind === 'imports' ? 'Check code in' : 'Check dependencies of'}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {SCOPES.map((s) => (
              <label key={s} className="flex items-center gap-2 text-sm">
                <Checkbox checked={r.scopes.includes(s)} onCheckedChange={(c) => set({ scopes: c ? [...r.scopes, s] : r.scopes.filter((x) => x !== s) })} />
                {SCOPE_LABEL[s]}
              </label>
            ))}
          </div>
        </fieldset>

        {r.kind === 'layers' ? (
          <LayersFields rule={r} texts={layerText} preview={preview} onChange={setLayers} onSameLayer={(v) => set({ sameLayer: v } as Partial<ArchRule>)} />
        ) : (
          <>
            <PatternField id="rule-from" label={help.from} placeholder={help.fromPh} value={fromText} onChange={setFromText} preview={preview.lists[0]} />
            <div className="grid gap-2">
              <Label>They</Label>
              <Select value={r.mode} onValueChange={(v) => set({ mode: v as 'deny' | 'only' } as Partial<ArchRule>)}>
                <SelectTrigger className="w-full" aria-label="Mode" data-testid="rule-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="deny">must not {r.kind === 'imports' ? 'use' : 'depend on'} these</SelectItem>
                  <SelectItem value="only">may only {r.kind === 'imports' ? 'use' : 'depend on'} these</SelectItem>
                </SelectContent>
              </Select>
              {r.mode === 'only' && (
                <p className="text-xs text-muted-foreground">
                  {r.kind === 'imports'
                    ? `Their own packages and the standard libraries (${STANDARD_LIBRARY.join(', ')}) are always allowed.`
                    : r.kind === 'module-deps'
                      ? 'Modules matched above are always allowed too.'
                      : 'Libraries not listed below break the rule.'}
                </p>
              )}
            </div>
            <PatternField id="rule-to" label={help.to} placeholder={help.toPh} value={toText} onChange={setToText} preview={preview.lists[1]} />
          </>
        )}
        <div className="grid gap-2">
          <Label htmlFor="rule-description">Why (optional)</Label>
          <Input id="rule-description" value={r.description ?? ''} onChange={(e) => set({ description: e.target.value || undefined })} />
        </div>
        {errors.length > 0 && (
          <ul className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm text-destructive" data-testid="rule-errors">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
      </div>
      <DialogFooter className="sm:justify-between">
        {!isNew ? (
          <Button variant="ghost" className="text-destructive" onClick={() => onDelete(r.id)} data-testid="rule-delete">
            <Trash2 /> Delete rule
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} data-testid="rule-save">
            {isNew ? 'Add rule' : 'Save'}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

function PatternField({ id, label, placeholder, value, onChange, preview }: { id: string; label: string; placeholder: string; value: string; onChange: (v: string) => void; preview?: { count: number; sample: string[]; noun: string } }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Textarea id={id} value={value} placeholder={`${placeholder}\n(one pattern per line)`} onChange={(e) => onChange(e.target.value)} className="min-h-16 font-mono text-xs" data-testid={id} />
      <MatchPreview preview={preview} empty={!value.trim()} />
    </div>
  );
}

function MatchPreview({ preview, empty }: { preview?: { count: number; sample: string[]; noun: string }; empty: boolean }) {
  if (!preview || empty) return null;
  const plural = preview.count === 1 ? preview.noun : preview.noun === 'library' ? 'libraries' : `${preview.noun}s`;
  return (
    <p className={preview.count ? 'text-xs text-muted-foreground' : 'text-xs text-amber-600 dark:text-amber-400'} data-testid="rule-preview">
      {preview.count ? `Matches ${preview.count} ${plural}: ` : `Matches no ${plural} in this project.`}
      {preview.count > 0 && <span className="font-mono">{preview.sample.join(', ')}{preview.count > preview.sample.length ? ', …' : ''}</span>}
    </p>
  );
}

function LayersFields({
  rule,
  texts,
  preview,
  onChange,
  onSameLayer,
}: {
  rule: Extract<ArchRule, { kind: 'layers' }>;
  texts: string[];
  preview: { lists: { count: number; sample: string[]; noun: string }[] };
  onChange: (layers: Layer[], texts: string[]) => void;
  onSameLayer: (v: 'allow' | 'deny') => void;
}) {
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= rule.layers.length) return;
    const layers = [...rule.layers];
    const t = [...texts];
    [layers[i], layers[j]] = [layers[j]!, layers[i]!];
    [t[i], t[j]] = [t[j]!, t[i]!];
    onChange(layers, t);
  };
  return (
    <div className="grid gap-3">
      <p className="text-sm">
        Layers, top first. Each module may only depend on modules in the layers below its own. Modules in no layer aren’t checked.
      </p>
      <ol className="grid gap-3">
        {rule.layers.map((l, i) => (
          <li key={i} className="grid gap-2 rounded-md border p-3" data-testid="rule-layer">
            <div className="flex items-center gap-2">
              <span className="w-5 text-center font-mono text-xs text-muted-foreground">{i + 1}</span>
              <Input
                aria-label={`Layer ${i + 1} name`}
                value={l.name}
                onChange={(e) => onChange(rule.layers.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)), texts)}
                className="h-8"
              />
              <Button variant="ghost" size="icon-sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="Move down" disabled={i === rule.layers.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove layer"
                disabled={rule.layers.length <= 2}
                onClick={() => onChange(rule.layers.filter((_, k) => k !== i), texts.filter((_, k) => k !== i))}
              >
                <Trash2 />
              </Button>
            </div>
            <Textarea
              aria-label={`Layer ${i + 1} modules`}
              value={texts[i] ?? ''}
              placeholder={':feature:**\n(one module pattern per line)'}
              onChange={(e) => onChange(rule.layers, texts.map((t, k) => (k === i ? e.target.value : t)))}
              className="min-h-14 font-mono text-xs"
            />
            <MatchPreview preview={preview.lists[i]} empty={!(texts[i] ?? '').trim()} />
          </li>
        ))}
      </ol>
      <Button variant="outline" size="sm" className="justify-self-start" onClick={() => onChange([...rule.layers, { name: `layer ${rule.layers.length + 1}`, modules: [] }], [...texts, ''])}>
        <Plus /> Add layer
      </Button>
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={rule.sameLayer === 'deny'} onCheckedChange={(c) => onSameLayer(c ? 'deny' : 'allow')} />
        Modules in the same layer must not depend on each other
      </label>
    </div>
  );
}
