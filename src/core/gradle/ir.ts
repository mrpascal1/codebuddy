/**
 * A small syntax tree shared by Kotlin (.gradle.kts, convention plugin .kt) and Groovy (.gradle)
 * build logic. Both front ends convert to it, so one interpreter understands both languages.
 * It keeps only what dependency analysis needs; anything else becomes `other`.
 */
export type Expr =
  | { k: 'str'; v: string; dynamic: boolean }
  | { k: 'num'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'null' }
  | { k: 'name'; v: string }
  | { k: 'member'; obj: Expr; name: string }
  | { k: 'call'; fn: Expr; args: Arg[]; lambda?: Stmt[]; typeArgs?: string }
  | { k: 'index'; obj: Expr; index: Expr }
  | { k: 'list'; items: Expr[] }
  | { k: 'map'; entries: { key: string; value: Expr }[] }
  | { k: 'lambda'; body: Stmt[] }
  | { k: 'binary'; op: string; left: Expr; right: Expr }
  | { k: 'other'; text: string };

export interface Arg {
  name?: string;
  value: Expr;
}

/** Where a statement came from, for evidence. `line` is 1-based. */
export interface Loc {
  line: number;
  text: string;
}

export type Stmt = Loc &
  (
    | { k: 'expr'; e: Expr }
    | { k: 'assign'; target: Expr; op: string; value: Expr }
    | { k: 'val'; name: string; value?: Expr; delegate?: Expr }
    | { k: 'if'; cond: string; then: Stmt[]; else?: Stmt[] }
    | { k: 'fun'; name: string; receiver?: string; params: string[]; body: Stmt[] }
    | { k: 'class'; name: string; object: boolean; supertypes: string[]; body: Stmt[] }
    | { k: 'package'; name: string }
    | { k: 'other' }
  );

export const str = (v: string, dynamic = false): Expr => ({ k: 'str', v, dynamic });

/** `a.b.c` for names and member chains; undefined when any part is not a plain name. */
export function dotted(e: Expr): string | undefined {
  if (e.k === 'name') return e.v;
  if (e.k === 'member') {
    const head = dotted(e.obj);
    return head === undefined ? undefined : `${head}.${e.name}`;
  }
  return undefined;
}

/** Name of what a call invokes: `dependencies`, `commonMain.dependencies`, or a string callee like `"implementation"`. */
export function calleeName(call: Extract<Expr, { k: 'call' }>): string | undefined {
  if (call.fn.k === 'str') return call.fn.v;
  return dotted(call.fn);
}

/** Last segment of the callee: `pluginManager.apply` → `apply`. */
export function calleeTail(call: Extract<Expr, { k: 'call' }>): string | undefined {
  if (call.fn.k === 'name') return call.fn.v;
  if (call.fn.k === 'member') return call.fn.name;
  if (call.fn.k === 'str') return call.fn.v;
  return undefined;
}

export function asCall(e: Expr | undefined): Extract<Expr, { k: 'call' }> | undefined {
  return e?.k === 'call' ? e : undefined;
}

/** Plain string value of a literal (static strings only unless `allowDynamic`). */
export function strValue(e: Expr | undefined, allowDynamic = false): string | undefined {
  if (e?.k === 'str' && (allowDynamic || !e.dynamic)) return e.v;
  return undefined;
}

export function positional(call: Extract<Expr, { k: 'call' }>): Expr[] {
  return call.args.filter((a) => !a.name).map((a) => a.value);
}

export function named(call: Extract<Expr, { k: 'call' }>, name: string): Expr | undefined {
  return call.args.find((a) => a.name === name)?.value;
}

/** Collapses whitespace and trims a source snippet for evidence display. */
export function snippet(text: string, max = 240): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/** Reconstructs readable source for an expression (used in diagnostics and evidence). */
export function render(e: Expr): string {
  switch (e.k) {
    case 'str':
      return JSON.stringify(e.v);
    case 'num':
      return e.v;
    case 'bool':
      return String(e.v);
    case 'null':
      return 'null';
    case 'name':
      return e.v;
    case 'member':
      return `${render(e.obj)}.${e.name}`;
    case 'call':
      return `${render(e.fn)}${e.typeArgs ?? ''}(${e.args.map((a) => (a.name ? `${a.name} = ${render(a.value)}` : render(a.value))).join(', ')})${e.lambda ? ' { … }' : ''}`;
    case 'index':
      return `${render(e.obj)}[${render(e.index)}]`;
    case 'list':
      return `[${e.items.map(render).join(', ')}]`;
    case 'map':
      return `[${e.entries.map((x) => `${x.key}: ${render(x.value)}`).join(', ')}]`;
    case 'lambda':
      return '{ … }';
    case 'binary':
      return `${render(e.left)} ${e.op} ${render(e.right)}`;
    case 'other':
      return e.text;
  }
}
