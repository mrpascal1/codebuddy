import type { BindingKind, ContainerKind } from '@/core/di/model';
import type { BindingCategory } from '@/core/graph/diGraph';
import { cssColor, slotColor } from '@/app/graph/palette';

/** Binding categories in palette order; colour follows the category, never its position on screen. */
export const CATEGORY_ORDER: BindingCategory[] = ['constructor', 'module', 'android', 'assisted', 'site'];

export const CATEGORY_LABEL: Record<BindingCategory, string> = {
  constructor: 'Class with an injected constructor',
  module: 'Provided by a module method',
  android: 'ViewModel or worker',
  assisted: 'Assisted injection',
  site: 'Injection site (receives only)',
  missing: 'No provider found in the project',
  builtin: 'Provided by the framework',
};

/** Container kinds in palette order; Dagger components share the Hilt component colour. */
export const CONTAINER_ORDER: ContainerKind[] = ['hilt-component', 'dagger-module', 'koin-module', 'koin-scope', 'koin-app'];

export const CONTAINER_LABEL: Record<ContainerKind, string> = {
  'hilt-component': 'Hilt component',
  component: 'Dagger component',
  subcomponent: 'Dagger subcomponent',
  'dagger-module': 'Dagger / Hilt module',
  'koin-module': 'Koin module',
  'koin-scope': 'Koin scope',
  'koin-app': 'Koin application',
  unscoped: 'Not in a container',
};

export const BINDING_KIND_LABEL: Record<BindingKind, string> = {
  inject: '@Inject constructor',
  provides: '@Provides',
  binds: '@Binds',
  'binds-instance': '@BindsInstance',
  multibinds: '@Multibinds',
  optional: '@BindsOptionalOf',
  'assisted-inject': '@AssistedInject',
  'assisted-factory': '@AssistedFactory',
  'hilt-viewmodel': '@HiltViewModel',
  'hilt-worker': '@HiltWorker',
  'koin-single': 'Koin single',
  'koin-factory': 'Koin factory',
  'koin-scoped': 'Koin scoped',
  'koin-viewmodel': 'Koin viewModel',
  'koin-worker': 'Koin worker',
  'koin-fragment': 'Koin fragment',
  'injection-site': 'Injection site',
};

/** Colour for a DI colour key: a binding category, a container kind, or `missing` (the destructive token). */
export function diColor(key: string, theme: 'light' | 'dark'): string {
  if (key === 'missing') return cssColor(getComputedStyle(document.documentElement).getPropertyValue('--destructive').trim() || '#d33');
  const c = CATEGORY_ORDER.indexOf(key as BindingCategory);
  if (c >= 0) return slotColor(c, theme);
  if (key === 'component' || key === 'subcomponent') return slotColor(0, theme);
  const k = CONTAINER_ORDER.indexOf(key as ContainerKind);
  return slotColor(k >= 0 ? k : -1, theme);
}
