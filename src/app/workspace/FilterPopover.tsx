import { SlidersHorizontal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { DEFAULT_FILTER, SCOPE_LABEL, type GraphFilter, type VariantChoices } from '@/core/graph/moduleGraph';
import type { Scope } from '@/core/gradle/config';

const SCOPES: Scope[] = ['main', 'test', 'androidTest', 'testFixtures'];
const ALL = '__all__';

export function FilterPopover({ filter, onChange, choices }: { filter: GraphFilter; onChange: (f: GraphFilter) => void; choices: VariantChoices }) {
  const changed =
    filter.scopes.join() !== DEFAULT_FILTER.scopes.join() ||
    !!filter.buildType ||
    !!filter.flavor ||
    filter.showBuildLogic !== DEFAULT_FILTER.showBuildLogic ||
    filter.showInferred !== DEFAULT_FILTER.showInferred ||
    filter.showExternal !== DEFAULT_FILTER.showExternal ||
    filter.showDiBuiltins !== DEFAULT_FILTER.showDiBuiltins ||
    filter.showCycles !== DEFAULT_FILTER.showCycles;
  const toggleScope = (s: Scope, on: boolean) => {
    const scopes = on ? [...filter.scopes, s] : filter.scopes.filter((x) => x !== s);
    if (scopes.length) onChange({ ...filter, scopes });
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" data-testid="filters">
          <SlidersHorizontal data-icon="inline-start" />
          Filters
          {changed && <Badge className="ml-0.5 size-1.5 rounded-full p-0" aria-label="Filters changed" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-4" aria-label="Filters">
        <fieldset className="space-y-2">
          <legend className="mb-2 text-xs font-medium text-muted-foreground">Show dependencies and code of</legend>
          {SCOPES.map((s) => (
            <div key={s} className="flex items-center gap-2">
              <Checkbox id={`scope-${s}`} checked={filter.scopes.includes(s)} onCheckedChange={(v) => toggleScope(s, v === true)} />
              <Label htmlFor={`scope-${s}`} className="font-normal">
                {SCOPE_LABEL[s]}
              </Label>
            </div>
          ))}
        </fieldset>
        <Separator />
        <div className="grid grid-cols-2 gap-3">
          <VariantSelect label="Build type" value={filter.buildType} options={choices.buildTypes} onChange={(v) => onChange({ ...filter, buildType: v })} />
          <VariantSelect label="Flavor" value={filter.flavor} options={choices.flavors} onChange={(v) => onChange({ ...filter, flavor: v })} />
        </div>
        <Separator />
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="show-inferred" className="flex-col items-start gap-0.5 font-normal">
              Conditional dependencies
              <span className="text-xs text-muted-foreground">Declared inside if / loops; drawn faded</span>
            </Label>
            <Switch id="show-inferred" checked={filter.showInferred} onCheckedChange={(v) => onChange({ ...filter, showInferred: v })} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="show-build-logic" className="flex-col items-start gap-0.5 font-normal">
              Build logic
              <span className="text-xs text-muted-foreground">Convention plugin builds and buildSrc</span>
            </Label>
            <Switch id="show-build-logic" checked={filter.showBuildLogic} onCheckedChange={(v) => onChange({ ...filter, showBuildLogic: v })} />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="show-external" className="flex-col items-start gap-0.5 font-normal">
              Outside packages
              <span className="text-xs text-muted-foreground">Code view: libraries, JDK and Android packages the code uses</span>
            </Label>
            <Switch id="show-external" checked={filter.showExternal} onCheckedChange={(v) => onChange({ ...filter, showExternal: v })} data-testid="show-external" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="show-di-builtins" className="flex-col items-start gap-0.5 font-normal">
              Framework-provided types
              <span className="text-xs text-muted-foreground">DI view: types Hilt or Koin provide, like Context</span>
            </Label>
            <Switch id="show-di-builtins" checked={filter.showDiBuiltins} onCheckedChange={(v) => onChange({ ...filter, showDiBuiltins: v })} data-testid="show-di-builtins" />
          </div>
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="show-cycles" className="flex-col items-start gap-0.5 font-normal">
              Highlight cycles
              <span className="text-xs text-muted-foreground">Module and Code views: arrows that form a cycle in production code, in red</span>
            </Label>
            <Switch id="show-cycles" checked={filter.showCycles} onCheckedChange={(v) => onChange({ ...filter, showCycles: v })} data-testid="show-cycles" />
          </div>
        </div>
        {changed && (
          <Button variant="ghost" size="sm" className="w-full" onClick={() => onChange(DEFAULT_FILTER)}>
            Reset filters
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

function VariantSelect({ label, value, options, onChange }: { label: string; value?: string; options: string[]; onChange: (v: string | undefined) => void }) {
  const id = `variant-${label.replace(/\s/g, '-').toLowerCase()}`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Select value={value ?? ALL} onValueChange={(v) => onChange(v === ALL ? undefined : v)} disabled={!options.length}>
        <SelectTrigger id={id} size="sm" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All</SelectItem>
          {options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
