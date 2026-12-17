import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Braces, ChevronRight, CircleCheck, Download, FilePlus2, Pencil, Plus, Ruler, Upload } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { newRuleId, parseRulesText, RULE_KIND_LABEL, RULE_TEMPLATES, rulesFile, type ArchRule, type RuleKind, type RuleResult } from '@/core/analysis/rules';
import { SCOPE_LABEL } from '@/core/graph/moduleGraph';
import type { DiagnosticLink, ProjectModel } from '@/core/model';
import { ProblemRow } from '@/app/workspace/ProblemsView';
import { blankRule, RuleEditor } from './RuleEditor';

const SEVERITY_LABEL = { error: 'Error', warning: 'Warning', info: 'Note' } as const;
/** Violations listed under a rule before pointing at Problems. */
const SHOWN = 20;

interface Props {
  model: ProjectModel;
  rules: ArchRule[];
  results: RuleResult[];
  onChange: (rules: ArchRule[]) => void;
  onSelectModule: (id: string) => void;
  onLink: (link: DiagnosticLink) => void;
  onShowProblems: () => void;
}

export function RulesPanel({ model, rules, results, onChange, onSelectModule, onLink, onShowProblems }: Props) {
  const [editing, setEditing] = useState<{ rule: ArchRule; isNew: boolean } | undefined>();
  const [jsonOpen, setJsonOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const byId = new Map(results.map((r) => [r.rule.id, r]));

  const save = (r: ArchRule) => {
    onChange(rules.some((x) => x.id === r.id) ? rules.map((x) => (x.id === r.id ? r : x)) : [...rules, r]);
    setEditing(undefined);
  };

  const exportRules = () => {
    const blob = new Blob([JSON.stringify(rulesFile(rules), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const safe = model.name.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
    const a = Object.assign(document.createElement('a'), { href: url, download: `${safe}-codebuddy-rules.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const importRules = async (file: File) => {
    const { rules: read, errors } = parseRulesText(await file.text());
    if (errors.length && !read.length) {
      toast.error('Could not read the rules file', { description: errors[0] });
      return;
    }
    // Rules with the same id replace the ones here, so importing the same file twice changes nothing.
    const ids = new Set(read.map((r) => r.id));
    onChange([...rules.filter((r) => !ids.has(r.id)), ...read]);
    toast.success(`Imported ${read.length} rule${read.length === 1 ? '' : 's'}`, errors.length ? { description: `${errors.length} could not be read: ${errors[0]}` } : undefined);
  };

  const addMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" data-testid="add-rule">
          <Plus /> Add rule
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel>From a template</DropdownMenuLabel>
        {RULE_TEMPLATES.map((t) => (
          <DropdownMenuItem key={t.title} onSelect={() => setEditing({ rule: t.make(), isNew: true })} className="flex-col items-start gap-0.5" data-testid="rule-template">
            <span>{t.title}</span>
            <span className="text-xs text-muted-foreground">{t.description}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Blank</DropdownMenuLabel>
        {(Object.keys(RULE_KIND_LABEL) as RuleKind[]).map((k) => (
          <DropdownMenuItem key={k} onSelect={() => setEditing({ rule: blankRule(k, newRuleId()), isNew: true })} data-testid={`blank-rule-${k}`}>
            <FilePlus2 /> {RULE_KIND_LABEL[k]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="space-y-4" data-testid="rules-panel">
      <div className="flex flex-wrap items-center gap-2">
        {addMenu}
        <Button variant="outline" size="sm" onClick={() => setJsonOpen(true)} data-testid="rules-json">
          <Braces /> Edit as JSON
        </Button>
        <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} data-testid="import-rules">
          <Upload /> Import…
        </Button>
        <Button variant="outline" size="sm" onClick={exportRules} disabled={!rules.length} data-testid="export-rules">
          <Download /> Export…
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          data-testid="rules-file-input"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importRules(f);
          }}
        />
        <p className="min-w-60 flex-1 text-xs text-muted-foreground">Rules last for this session. Keep them with Export, or with Save analysis as JSON.</p>
      </div>

      {rules.length === 0 ? (
        <Empty className="border" data-testid="rules-empty">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Ruler />
            </EmptyMedia>
            <EmptyTitle>No architecture rules yet</EmptyTitle>
            <EmptyDescription>Say which modules, packages and libraries may depend on which. Breaks show up here and in Problems.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>{addMenu}</EmptyContent>
        </Empty>
      ) : (
        <ul className="space-y-3" data-testid="rule-list">
          {rules.map((r) => (
            <RuleCard
              key={r.id}
              rule={r}
              result={byId.get(r.id)}
              onToggle={(on) => onChange(rules.map((x) => (x.id === r.id ? { ...x, enabled: on } : x)))}
              onEdit={() => setEditing({ rule: structuredClone(r), isNew: false })}
              onSelectModule={onSelectModule}
              onLink={onLink}
              onShowProblems={onShowProblems}
            />
          ))}
        </ul>
      )}

      <RuleEditor
        model={model}
        rule={editing?.rule}
        isNew={!!editing?.isNew}
        onSave={save}
        onDelete={(id) => {
          onChange(rules.filter((r) => r.id !== id));
          setEditing(undefined);
        }}
        onClose={() => setEditing(undefined)}
      />
      <JsonDialog open={jsonOpen} rules={rules} onClose={() => setJsonOpen(false)} onApply={(r) => (onChange(r), setJsonOpen(false))} />
    </div>
  );
}

function RuleCard({
  rule,
  result,
  onToggle,
  onEdit,
  onSelectModule,
  onLink,
  onShowProblems,
}: {
  rule: ArchRule;
  result?: RuleResult;
  onToggle: (on: boolean) => void;
  onEdit: () => void;
  onSelectModule: (id: string) => void;
  onLink: (l: DiagnosticLink) => void;
  onShowProblems: () => void;
}) {
  const [open, setOpen] = useState(false);
  const v = result?.violations ?? [];
  const summary =
    rule.kind === 'layers'
      ? rule.layers.map((l) => l.name).join(' → ')
      : `${rule.from.join(', ')} ${rule.mode === 'deny' ? (rule.kind === 'imports' ? 'must not use' : 'must not depend on') : rule.kind === 'imports' ? 'may only use' : 'may only depend on'} ${rule.to.join(', ')}`;
  return (
    <li className={cn('rounded-lg border bg-card p-4', !rule.enabled && 'opacity-70')} data-testid="rule" data-rule={rule.id}>
      <div className="flex flex-wrap items-start gap-3">
        <Switch checked={rule.enabled} onCheckedChange={onToggle} aria-label={`Check “${rule.name}”`} className="mt-0.5" data-testid="rule-enabled" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium" data-testid="rule-title">
              {rule.name}
            </span>
            <Badge variant="outline">{RULE_KIND_LABEL[rule.kind]}</Badge>
            <Badge variant="outline">{SEVERITY_LABEL[rule.severity]}</Badge>
            {rule.scopes.length !== 1 || rule.scopes[0] !== 'main' ? <Badge variant="outline">{rule.scopes.map((s) => SCOPE_LABEL[s]).join(', ')}</Badge> : null}
          </div>
          <p className="font-mono text-xs break-words text-muted-foreground">{summary}</p>
          {rule.description && <p className="text-xs text-muted-foreground">{rule.description}</p>}
        </div>
        <div className="flex items-center gap-2">
          {!rule.enabled ? (
            <span className="text-xs text-muted-foreground">Off</span>
          ) : v.length ? (
            <Badge variant={rule.severity === 'error' ? 'destructive' : 'secondary'} className="font-mono tabular-nums" data-testid="rule-count">
              {v.length} {v.length === 1 ? 'break' : 'breaks'}
            </Badge>
          ) : (
            <span className="flex items-center gap-1 text-xs text-muted-foreground" data-testid="rule-count">
              <CircleCheck className="size-3.5" /> Passes
            </span>
          )}
          <Button variant="ghost" size="icon-sm" aria-label={`Edit “${rule.name}”`} onClick={onEdit} data-testid="edit-rule">
            <Pencil />
          </Button>
        </div>
      </div>
      {rule.enabled && v.length > 0 && (
        <Collapsible open={open} onOpenChange={setOpen} className="mt-3">
          <CollapsibleTrigger className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground" data-testid="rule-breaks-toggle">
            <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
            Show where it breaks
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="divide-y">
              {v.slice(0, SHOWN).map((d, i) => (
                <ProblemRow key={i} d={d} onSelectModule={onSelectModule} onLink={onLink} compact />
              ))}
            </ul>
            {v.length > SHOWN && (
              <Button variant="ghost" size="sm" onClick={onShowProblems}>
                See all {v.length} in Problems
              </Button>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </li>
  );
}

function JsonDialog({ open, rules, onClose, onApply }: { open: boolean; rules: ArchRule[]; onClose: () => void; onApply: (r: ArchRule[]) => void }) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-3xl" data-testid="rules-json-dialog">
        {open && <JsonForm rules={rules} onClose={onClose} onApply={onApply} />}
      </DialogContent>
    </Dialog>
  );
}

function JsonForm({ rules, onClose, onApply }: { rules: ArchRule[]; onClose: () => void; onApply: (r: ArchRule[]) => void }) {
  const [text, setText] = useState(() => JSON.stringify(rules, null, 2));
  const [errors, setErrors] = useState<string[]>([]);
  const apply = () => {
    const r = parseRulesText(text);
    if (r.errors.length) setErrors(r.errors);
    else onApply(r.rules);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>Rules as JSON</DialogTitle>
        <DialogDescription>
          A list of rules. Each has a <code className="font-mono">kind</code> (<code className="font-mono">module-deps</code>, <code className="font-mono">imports</code>,{' '}
          <code className="font-mono">module-libraries</code> or <code className="font-mono">layers</code>), a <code className="font-mono">name</code>, a{' '}
          <code className="font-mono">severity</code> and <code className="font-mono">scopes</code>; then <code className="font-mono">from</code>, <code className="font-mono">mode</code> (
          <code className="font-mono">deny</code> or <code className="font-mono">only</code>) and <code className="font-mono">to</code>, or <code className="font-mono">layers</code> and{' '}
          <code className="font-mono">sameLayer</code>.
        </DialogDescription>
      </DialogHeader>
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        aria-label="Rules JSON"
        aria-invalid={errors.length > 0}
        className="max-h-[55dvh] min-h-64 font-mono text-xs [field-sizing:fixed]"
        data-testid="rules-json-text"
      />
      {errors.length > 0 && (
        <ul className="max-h-32 space-y-1 overflow-y-auto rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm text-destructive" data-testid="rules-json-errors">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={apply} data-testid="rules-json-apply">
          Apply
        </Button>
      </DialogFooter>
    </>
  );
}
