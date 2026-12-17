import type { Node } from 'web-tree-sitter';
import type { DeclKind, DeclQuality, Lang, MethodQuality, SuperFact } from '@/core/code/facts';

/**
 * Gathers class metrics while the code extractor walks a syntax tree (one walk serves both). Field uses and calls
 * are kept per method only until `finish`, which turns them into numbers (LCOM4, RFC); nothing else leaves the worker.
 */

/** One method being measured. Rows are 0-based. */
export interface MethodWork {
  name: string;
  line: number;
  start: number;
  end: number;
  params: number;
  isStatic: boolean;
  override: boolean;
  cc: number;
  depth: number;
  /** Bare names read or written (fields unless a parameter or local has the name). */
  uses: Set<string>;
  /** `this.x`: always a field. */
  thisUses: Set<string>;
  locals: Set<string>;
  /** Bare `foo()` / `this.foo()`: maybe one of the class's own methods. */
  ownCalls: Set<string>;
  /** Every called method name (for RFC). */
  calls: Set<string>;
}

interface DeclWork {
  kind: DeclKind;
  outer: number;
  start: number;
  end: number;
  companion: boolean;
  /** Field name → static. */
  fields: Map<string, boolean>;
  methods: MethodWork[];
  /** Decisions outside methods: constructors, init blocks, initialisers, accessors. */
  extraCc: number;
  supers: SuperFact[];
  /** File facade: rows of its top-level functions and properties. */
  spans?: [number, number][];
}

/** Kotlin standard-library scope and precondition functions: language plumbing rather than collaborators. */
const IGNORED_CALLS = new Set(['let', 'run', 'with', 'apply', 'also', 'takeIf', 'takeUnless', 'repeat', 'require', 'requireNotNull', 'check', 'checkNotNull', 'error', 'TODO', 'lazy']);

const COMMENTS = ['line_comment', 'block_comment'];

export class QualityCollector {
  private readonly decls: DeclWork[] = [];

  add(kind: DeclKind, outer: number, start: number, end: number, companion = false) {
    this.decls.push({ kind, outer, start, end, companion, fields: new Map(), methods: [], extraCc: 0, supers: [], ...(kind === 'file' ? { spans: [] } : {}) });
  }

  field(decl: number, name: string, isStatic: boolean) {
    const d = this.decls[decl];
    if (!d || !name) return;
    d.fields.set(name, isStatic || d.companion);
  }

  /** Rows a file facade's top-level property covers. */
  span(decl: number, node: Node) {
    this.decls[decl]?.spans?.push([node.startPosition.row, node.endPosition.row]);
  }

  method(decl: number, name: string, nameNode: Node, start: number, end: number, params: number, isStatic: boolean, override: boolean): MethodWork | undefined {
    const d = this.decls[decl];
    if (!d) return undefined;
    const m: MethodWork = {
      name, line: nameNode.startPosition.row + 1, start, end, params, isStatic: isStatic || d.companion, override, cc: 1, depth: 0,
      uses: new Set(), thisUses: new Set(), locals: new Set(), ownCalls: new Set(), calls: new Set(),
    };
    d.methods.push(m);
    d.spans?.push([start, end]);
    return m;
  }

  super(decl: number, name: string, ext: boolean | undefined) {
    const d = this.decls[decl];
    if (d && name && !d.supers.some((s) => s.name === name)) d.supers.push(ext === undefined ? { name } : { name, extends: ext });
  }

  /** Adds `n`'s decision points to the method (or, outside methods, to the declaration) and returns the nesting increase. */
  flow(n: Node, lang: Lang, m: MethodWork | undefined, decl: number): number {
    const t = n.type;
    let decisions = 0;
    let nests = false;
    if (lang === 'kotlin') {
      switch (t) {
        case 'if_expression':
          decisions = 1;
          nests = !isElseIf(n, 'if_expression');
          break;
        case 'for_statement':
        case 'while_statement':
        case 'do_while_statement':
          decisions = 1;
          nests = true;
          break;
        case 'catch_block':
          decisions = 1;
          break;
        case 'when_expression':
        case 'try_expression':
          nests = true;
          break;
        case 'when_entry':
          decisions = n.childrenForFieldName('condition').length;
          break;
        case 'binary_expression': {
          const op = n.childForFieldName('operator')?.type;
          if (op === '&&' || op === '||' || op === '?:') decisions = 1;
          break;
        }
        default:
          return 0;
      }
    } else {
      switch (t) {
        case 'if_statement':
          decisions = 1;
          nests = !isElseIf(n, 'if_statement');
          break;
        case 'for_statement':
        case 'enhanced_for_statement':
        case 'while_statement':
        case 'do_statement':
          decisions = 1;
          nests = true;
          break;
        case 'catch_clause':
        case 'ternary_expression':
          decisions = 1;
          break;
        case 'switch_expression':
        case 'try_statement':
        case 'try_with_resources_statement':
          nests = true;
          break;
        case 'switch_label': {
          let isDefault = false;
          for (let i = 0; i < n.childCount; i++) if (n.child(i)?.type === 'default') isDefault = true;
          decisions = isDefault ? 0 : Math.max(1, n.namedChildCount);
          break;
        }
        case 'binary_expression': {
          const op = n.childForFieldName('operator')?.type;
          if (op === '&&' || op === '||') decisions = 1;
          break;
        }
        default:
          return 0;
      }
    }
    if (m) m.cc += decisions;
    else if (decisions) {
      const d = this.decls[decl];
      if (d) d.extraCc += decisions;
    }
    return nests ? 1 : 0;
  }

  finish(source: string, root: Node): DeclQuality[] {
    const code = codeLinePrefix(source, root);
    const loc = (a: number, b: number) => (b < a ? 0 : code[Math.min(b + 1, code.length - 1)]! - code[Math.max(0, a)]!);

    // A companion object's members are the outer declaration's static members.
    for (const d of this.decls) {
      if (!d.companion || d.outer < 0) continue;
      const o = this.decls[d.outer]!;
      for (const [name] of d.fields) o.fields.set(name, true);
      for (const m of d.methods) {
        m.isStatic = true;
        o.methods.push(m);
      }
      o.extraCc += d.extraCc;
    }

    return this.decls.map((d) => {
      const methods = d.companion && d.outer >= 0 ? [] : d.methods;
      const out: MethodQuality[] = methods.map((m) => ({
        name: m.name,
        line: m.line,
        loc: loc(m.start, m.end),
        cc: m.cc,
        depth: m.depth,
        params: m.params,
        ...(m.isStatic ? { static: true as const } : {}),
        ...(m.override ? { override: true as const } : {}),
      }));
      const own = new Set(methods.map((m) => m.name));
      const called = new Set<string>();
      for (const m of methods) for (const c of m.calls) if (!own.has(c) && !IGNORED_CALLS.has(c)) called.add(c);
      let wmc = d.extraCc;
      let maxCc = 0;
      for (const m of methods) {
        wmc += m.cc;
        maxCc = Math.max(maxCc, m.cc);
      }
      const fields = d.companion && d.outer >= 0 ? new Map<string, boolean>() : d.fields;
      let nosf = 0;
      for (const s of fields.values()) if (s) nosf++;
      const q: DeclQuality = {
        endLine: (d.spans?.length ? Math.max(d.end, ...d.spans.map((x) => x[1])) : d.end) + 1,
        loc: d.spans ? d.spans.reduce((s, [a, b]) => s + loc(a, b), 0) : loc(d.start, d.end),
        nof: fields.size,
        nosf,
        nom: out.length,
        nosm: out.filter((m) => m.static).length,
        norm: out.filter((m) => m.override).length,
        wmc,
        maxCc,
        rfc: out.length + called.size,
        supers: d.supers,
        methods: out,
      };
      const lcom = d.companion || d.kind === 'interface' || d.kind === 'annotation' || d.kind === 'file' || d.kind === 'typealias' ? undefined : lcom4(methods, fields);
      if (lcom !== undefined) q.lcom4 = lcom;
      if (d.companion) q.companion = true;
      return q;
    });
  }
}

/** `else if`: an if whose parent is the if it is the else branch of. */
function isElseIf(n: Node, ifType: string): boolean {
  const p = n.parent;
  if (p?.type !== ifType) return false;
  return n.previousSibling?.type === 'else';
}

/**
 * LCOM4 (Hitz & Montazeri): instance methods are joined when they use the same instance field or one calls the
 * other; the result is the number of connected groups. Undefined without instance methods.
 */
export function lcom4(methods: MethodWork[], fields: Map<string, boolean>): number | undefined {
  const inst = methods.filter((m) => !m.isStatic);
  if (!inst.length) return undefined;
  const parent = inst.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]!]!;
      i = parent[i]!;
    }
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const byName = new Map<string, number[]>();
  inst.forEach((m, i) => {
    const l = byName.get(m.name);
    if (l) l.push(i);
    else byName.set(m.name, [i]);
  });
  const fieldUser = new Map<string, number>();
  inst.forEach((m, i) => {
    const used = new Set(m.thisUses);
    for (const u of m.uses) if (!m.locals.has(u)) used.add(u);
    for (const f of used) {
      if (fields.get(f) !== false) continue; // static or not a field
      const first = fieldUser.get(f);
      if (first === undefined) fieldUser.set(f, i);
      else union(first, i);
    }
    for (const c of m.ownCalls) for (const j of byName.get(c) ?? []) union(i, j);
  });
  const roots = new Set<number>();
  for (let i = 0; i < inst.length; i++) roots.add(find(i));
  return roots.size;
}

/** `prefix[r]` = number of code lines (non-blank once comments are removed) in rows before `r`. */
export function codeLinePrefix(source: string, root: Node): Uint32Array {
  const lines = source.split('\n');
  const starts = new Array<number>(lines.length);
  let off = 0;
  for (let i = 0; i < lines.length; i++) {
    starts[i] = off;
    off += lines[i]!.length + 1;
  }
  const masked = new Map<number, string>();
  for (const c of root.descendantsOfType(COMMENTS)) {
    const sr = c.startPosition.row;
    const er = c.endPosition.row;
    for (let r = sr; r <= er && r < lines.length; r++) {
      const text = masked.get(r) ?? lines[r]!;
      const a = r === sr ? c.startIndex - starts[r]! : 0;
      const b = r === er ? c.endIndex - starts[r]! : text.length;
      masked.set(r, text.slice(0, Math.max(0, a)) + ' '.repeat(Math.max(0, b - a)) + text.slice(Math.max(0, b)));
    }
  }
  const prefix = new Uint32Array(lines.length + 1);
  for (let i = 0; i < lines.length; i++) prefix[i + 1] = prefix[i]! + ((masked.get(i) ?? lines[i]!).trim() ? 1 : 0);
  return prefix;
}
