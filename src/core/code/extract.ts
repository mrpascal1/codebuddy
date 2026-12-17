import type { Node, Tree } from 'web-tree-sitter';
import { QualityCollector, type MethodWork } from '@/core/quality/collect';
import type { DeclFacts, DeclKind, FileFacts, ImportFacts, Lang, RefFacts, RefKind } from './facts';

/**
 * Turns a Java or Kotlin syntax tree into FileFacts. No type inference: a name counts as a reference when it is
 * written as a type, an annotation, a capitalised name in code (`Foo()`, `Foo.bar()`, `Foo::class`) or a
 * lower-case call that may turn out to be a top-level function or static import.
 */
export function extractFacts(path: string, lang: Lang, source: string, tree: Tree): FileFacts {
  const c = new Collector(path, lang, source);
  if (lang === 'kotlin') new KotlinWalker(c).file(tree.rootNode);
  else new JavaWalker(c).file(tree.rootNode);
  return c.finish(hasVisibleError(tree), tree.rootNode);
}

/**
 * The Kotlin grammar marks some valid one-line bodies (`object A { const val X = 1 }`) as having an error without
 * any ERROR or MISSING node in the tree; only count errors that are really there.
 */
function hasVisibleError(tree: Tree): boolean {
  if (!tree.rootNode.hasError) return false;
  const c = tree.walk();
  try {
    for (;;) {
      const n = c.currentNode;
      if (n.isError || n.isMissing) return true;
      if (n.hasError && c.gotoFirstChild()) continue;
      while (!c.gotoNextSibling()) if (!c.gotoParent()) return false;
    }
  } finally {
    c.delete();
  }
}

const CAPITALISED = /^[A-Z]/;
/** `MAX_SIZE`, `RED`: constants and enum entries, not types. Single letters (`R`) stay. */
const ALL_CAPS = /^[A-Z][A-Z0-9_]+$/;
const isTypeLike = (s: string) => CAPITALISED.test(s) && !ALL_CAPS.test(s);
const unquote = (s: string) => (s.startsWith('`') && s.endsWith('`') ? s.slice(1, -1) : s);

class Collector {
  pkg = '';
  readonly imports: ImportFacts[] = [];
  readonly decls: DeclFacts[] = [];
  readonly topLevel: string[] = [];
  private readonly refs = new Map<string, RefFacts>();
  private readonly lineText: Record<number, string> = {};
  private srcLines?: string[];
  private facadeIdx = -1;
  /** Type parameter names per owner, removed from refs at the end. */
  private readonly typeParams = new Map<number, Set<string>>();
  private readonly memberFns = new Map<number, Set<string>>();
  /** Class metrics, gathered in the same walk. */
  readonly q = new QualityCollector();
  /** Innermost declaration being walked (refs made inside a nested one are also tagged with it). */
  curDecl = -1;

  constructor(
    readonly path: string,
    readonly lang: Lang,
    private readonly source: string,
  ) {}

  /**
   * `node` is the name (its line is where the declaration is shown), or the declaration when it has none; `span`
   * is the first and last row (0-based) of the whole declaration, annotations included.
   */
  declare(name: string, kind: DeclKind, node: Node, outer: number, span: [number, number], companion = false): number {
    const parent = outer >= 0 ? this.decls[outer]!.fqn : this.pkg;
    const fqn = parent ? `${parent}.${name}` : name;
    this.decls.push({ name, fqn, kind, line: node.startPosition.row + 1, outer, annotations: [] });
    this.q.add(kind, outer, span[0], span[1], companion);
    return this.decls.length - 1;
  }

  /** The pseudo-declaration that owns Kotlin top-level functions and properties, made on first use. */
  facade(node: Node): number {
    if (this.facadeIdx < 0) {
      const file = this.path.slice(this.path.lastIndexOf('/') + 1);
      const base = file.replace(/\.kts?$/, '');
      const jvmName = base.charAt(0).toUpperCase() + base.slice(1) + 'Kt';
      this.decls.push({ name: file, fqn: this.pkg ? `${this.pkg}.${jvmName}` : jvmName, kind: 'file', line: node.startPosition.row + 1, outer: -1, annotations: [] });
      this.q.add('file', -1, node.startPosition.row, node.startPosition.row);
      this.facadeIdx = this.decls.length - 1;
    }
    return this.facadeIdx;
  }

  /** Functions declared inside a class: a capitalised call to one (`Example()`) is not a class reference. */
  memberFunction(owner: number, name: string) {
    if (owner < 0) return;
    let s = this.memberFns.get(owner);
    if (!s) this.memberFns.set(owner, (s = new Set()));
    s.add(name);
  }

  typeParam(owner: number, name: string) {
    let s = this.typeParams.get(owner);
    if (!s) this.typeParams.set(owner, (s = new Set()));
    s.add(name);
  }

  ref(owner: number, name: string, kind: RefKind, node: Node) {
    if (owner < 0 || !name) return;
    const key = `${owner}\u0000${kind}\u0000${name}`;
    const r = this.refs.get(key);
    const inner = this.curDecl >= 0 && this.curDecl !== owner ? this.curDecl : -1;
    if (r) {
      r.count++;
      if (inner >= 0) {
        if (!r.inner) r.inner = [inner];
        else if (!r.inner.includes(inner)) r.inner.push(inner);
      }
      return;
    }
    const line = node.startPosition.row + 1;
    this.refs.set(key, { owner, name, kind, line, count: 1, ...(inner >= 0 ? { inner: [inner] } : {}) });
    if (!(line in this.lineText)) {
      this.srcLines ??= this.source.split('\n');
      const text = (this.srcLines[line - 1] ?? '').trim().replace(/\s+/g, ' ');
      this.lineText[line] = text.length > 200 ? text.slice(0, 199) + '…' : text;
    }
  }

  /** Runs `walk` with `decl` as the innermost declaration. */
  within(decl: number, walk: () => void) {
    const prev = this.curDecl;
    this.curDecl = decl;
    try {
      walk();
    } finally {
      this.curDecl = prev;
    }
  }

  finish(hasErrors: boolean, root: Node): FileFacts {
    const refs: RefFacts[] = [];
    for (const r of this.refs.values()) {
      const head = r.name.split('.', 1)[0]!;
      if (this.typeParams.get(r.owner)?.has(head)) continue;
      if ((r.kind === 'expr' || r.kind === 'call') && head === r.name && this.memberFns.get(r.owner)?.has(head)) continue;
      // A class referring to itself (or its own nested classes) is not a dependency.
      const own = this.decls[r.owner]!;
      if (head === own.name && own.kind !== 'file') continue;
      refs.push(r);
    }
    const used = new Set(refs.map((r) => r.line));
    const lines: Record<number, string> = {};
    for (const l of used) lines[l] = this.lineText[l]!;
    let loc = 0;
    for (const l of (this.srcLines ?? this.source.split('\n'))) if (l.trim()) loc++;
    const facts: FileFacts = { path: this.path, lang: this.lang, package: this.pkg, imports: this.imports, decls: this.decls, refs, topLevel: this.topLevel, lines, loc, hasErrors };
    try {
      if (this.decls.length) facts.quality = this.q.finish(this.source, root);
    } catch {
      // Class metrics are extra: a failure here keeps the code facts.
    }
    return facts;
  }
}

/** Where the walker is: which top-level declaration owns references, and the innermost declaration. */
interface Ctx {
  owner: number;
  decl: number;
  /** Kind given to type names met here (supertype lists, annotations). */
  typeKind: RefKind;
  /** The method (function) being walked, for class metrics. */
  m?: MethodWork;
  /** Control-structure nesting inside `m`. */
  depth?: number;
  /** Inside an anonymous object (Kotlin `object :`, Java `new X() { }`): its functions are not the class's methods. */
  lit?: boolean;
}

const TOP: Ctx = { owner: -1, decl: -1, typeKind: 'type' };

class KotlinWalker {
  constructor(private readonly c: Collector) {}

  file(root: Node) {
    for (const n of root.namedChildren) {
      if (!n) continue;
      if (n.type === 'package_header') this.c.pkg = (n.namedChildren[0]?.text ?? '').replace(/\s+/g, '').split('.').map(unquote).join('.');
      else if (n.type === 'import') this.importNode(n);
      else this.node(n, TOP);
    }
  }

  private importNode(n: Node) {
    const named = n.namedChildren.filter((x): x is Node => !!x);
    const target = named[0];
    if (!target) return;
    const name = target.text.replace(/\s+/g, '').split('.').map(unquote).join('.');
    const wildcard = /\*\s*;?\s*$/.test(n.text);
    const alias = named[1]?.type === 'identifier' ? unquote(named[1].text) : undefined;
    this.c.imports.push({ name, alias, wildcard, line: n.startPosition.row + 1 });
  }

  private node(n: Node, ctx: Ctx): void {
    ctx = flow(this.c, n, 'kotlin', ctx);
    switch (n.type) {
      case 'class_declaration':
      case 'object_declaration':
      case 'companion_object':
      case 'type_alias':
        return this.declaration(n, ctx);
      case 'function_declaration':
      case 'property_declaration':
        if (ctx.decl === -1) return this.topLevelMember(n, ctx);
        if (n.type === 'function_declaration') {
          const fn = n.childForFieldName('name');
          if (fn) this.c.memberFunction(ctx.owner, unquote(fn.text));
          if (fn && !ctx.m && !ctx.lit) {
            const m = this.c.q.method(ctx.decl, unquote(fn.text), fn, n.startPosition.row, n.endPosition.row, ktParams(n), false, ktOverride(n));
            return this.children(n, { ...ctx, m, depth: 0 });
          }
        } else if (ctx.m) {
          for (const nm of ktPropertyNames(n)) ctx.m.locals.add(nm);
        } else if (!ctx.lit) {
          for (const nm of ktPropertyNames(n)) this.c.q.field(ctx.decl, nm, false);
        }
        break;
      case 'class_parameter':
        if (!ctx.m && !ctx.lit && ctx.decl >= 0 && hasToken(n, ['val', 'var'])) {
          const id = n.namedChildren.find((x) => x?.type === 'identifier');
          if (id) this.c.q.field(ctx.decl, unquote(id.text), false);
        }
        break;
      case 'parameter':
      case 'variable_declaration':
        if (ctx.m) {
          const id = n.namedChildren.find((x) => x?.type === 'identifier');
          if (id) ctx.m.locals.add(unquote(id.text));
        }
        break;
      case 'object_literal':
        return this.children(n, { ...ctx, lit: true });
      case 'user_type':
        return this.userType(n, ctx, ctx.typeKind);
      case 'annotation':
        this.annotation(n, ctx);
        return;
      case 'type_parameter': {
        const id = n.namedChildren.find((x) => x?.type === 'identifier');
        if (id) this.c.typeParam(ctx.owner, unquote(id.text));
        break;
      }
      case 'call_expression':
        return this.call(n, ctx);
      case 'navigation_expression':
        return this.navigation(n, ctx, false);
      case 'identifier': {
        const name = unquote(n.text);
        const skip = SKIP_IDENTIFIER_PARENT_KT.has(n.parent?.type ?? '');
        if (isTypeLike(name) && !skip) this.c.ref(ctx.owner, name, 'expr', n);
        else if (ctx.m && !skip) ctx.m.uses.add(name);
        return;
      }
      case 'annotated_expression':
        return this.annotatedExpression(n, ctx);
      case 'infix_expression':
        if (this.pseudoDeclaration(n, ctx, [])) return;
        break;
      case 'enum_entry':
        // The entry name is not a reference; its arguments and body may hold some.
        for (const ch of n.namedChildren) if (ch && ch.type !== 'identifier') this.node(ch, { ...ctx, lit: true });
        return;
    }
    this.children(n, ctx);
  }

  private children(n: Node, ctx: Ctx) {
    for (let i = 0; i < n.childCount; i++) {
      const ch = n.child(i);
      if (!ch || !ch.isNamed) continue;
      const field = n.fieldNameForChild(i);
      if (field === 'name') continue;
      this.node(ch, ctx);
    }
  }

  private declaration(n: Node, ctx: Ctx) {
    const nameNode = n.childForFieldName(n.type === 'type_alias' ? 'type' : 'name');
    const name = nameNode ? unquote(nameNode.text) : n.type === 'companion_object' ? 'Companion' : '';
    if (!name) return this.children(n, ctx);
    const idx = this.c.declare(name, kotlinKind(n), nameNode ?? n, ctx.decl, [n.startPosition.row, n.endPosition.row], n.type === 'companion_object');
    const top = ctx.decl === -1;
    const inner: Ctx = { owner: top ? idx : ctx.owner, decl: idx, typeKind: 'type' };
    this.c.within(idx, () => {
      for (let i = 0; i < n.childCount; i++) {
        const ch = n.child(i);
        if (!ch || !ch.isNamed) continue;
        const field = n.fieldNameForChild(i);
        if (field === 'name' || (n.type === 'type_alias' && field === 'type')) continue;
        if (ch.type === 'modifiers') this.modifiers(ch, inner, idx);
        else if (ch.type === 'delegation_specifiers') this.supertypes(ch, inner, top);
        else this.node(ch, inner);
      }
    });
  }

  /**
   * The grammar sometimes reads an annotated declaration as an expression, e.g. `@Qualifier annotation class Foo`
   * becomes the infix expression `annotation class Foo`, and `@A @B(x) internal interface E { … }` followed by a
   * top-level property becomes `internal interface E({ … })`. Recognise these as the declarations they are.
   */
  private annotatedExpression(n: Node, ctx: Ctx) {
    const annotations: Node[] = [];
    let cur: Node = n;
    while (cur.type === 'annotated_expression') {
      const named = cur.namedChildren.filter((x): x is Node => !!x);
      annotations.push(...named.filter((x) => x.type === 'annotation'));
      const inner = named.filter((x) => x.type !== 'annotation');
      if (inner.length !== 1) return this.children(n, ctx);
      cur = inner[0]!;
    }
    if (!this.pseudoDeclaration(cur, ctx, annotations)) this.children(n, ctx);
  }

  /** Returns false when `n` is not a misparsed declaration (it is then left for the caller to walk). */
  private pseudoDeclaration(n: Node, ctx: Ctx, annotations: Node[]): boolean {
    if (n.type !== 'infix_expression') return false;
    const tokens = flattenPseudo(n);
    let kw = tokens.findIndex((t) => t.type === 'identifier' && DECL_KEYWORDS.has(t.text));
    const isFun = kw < 0;
    if (isFun) kw = tokens.findIndex((t) => t.type === 'identifier' && t.text === 'fun');
    if (kw < 0 || tokens[kw + 1]?.type !== 'identifier') return false;
    const mods = tokens.slice(0, kw).map((t) => (t.type === 'identifier' ? t.text : ''));
    if (!mods.every((m) => PSEUDO_DECL_MODIFIERS.has(m))) return false;
    if (isFun) {
      // `@Composable private fun Name() { … }`: params and body come back as call arguments and a lambda.
      const name = unquote(tokens[kw + 1]!.text);
      let fnCtx = ctx;
      if (ctx.decl !== -1) this.c.memberFunction(ctx.owner, name);
      if (ctx.decl === -1) {
        fnCtx = { owner: this.c.facade(n), decl: -1, typeKind: 'type', m: ctx.m, depth: ctx.depth, lit: ctx.lit };
        if (!this.c.topLevel.includes(name)) this.c.topLevel.push(name);
      }
      if (!ctx.m && !ctx.lit) {
        const decl = ctx.decl === -1 ? fnCtx.owner : ctx.decl;
        const args = tokens.slice(kw + 2).find((t) => t.type === 'value_arguments');
        const start = (annotations[0] ?? n).startPosition.row;
        const m = this.c.q.method(decl, name, tokens[kw + 1]!, start, n.endPosition.row, args?.namedChildren.filter((x) => x?.type === 'value_argument').length ?? 0, false, false);
        fnCtx = { ...fnCtx, m, depth: 0 };
      }
      for (const a of annotations) this.annotation(a, fnCtx);
      for (const rest of tokens.slice(kw + 2)) {
        if (rest.type === 'lambda_literal') for (const ch of rest.namedChildren) ch && this.node(ch, fnCtx);
        else this.node(rest, fnCtx);
      }
      return true;
    }
    const word = tokens[kw]!.text;
    const kind: DeclKind = mods.includes('annotation') ? 'annotation' : mods.includes('enum') ? 'enum' : word === 'interface' ? 'interface' : word === 'object' ? 'object' : 'class';
    const nameNode = tokens[kw + 1]!;
    const idx = this.c.declare(unquote(nameNode.text), kind, nameNode, ctx.decl, [(annotations[0] ?? n).startPosition.row, n.endPosition.row]);
    const inner: Ctx = { owner: ctx.decl === -1 ? idx : ctx.owner, decl: idx, typeKind: 'type' };
    this.c.within(idx, () => {
      for (const a of annotations) {
        const an = this.annotation(a, inner);
        if (an) this.c.decls[idx]!.annotations.push(an);
      }
      for (const rest of tokens.slice(kw + 2)) {
        if (rest.type === 'lambda_literal') for (const ch of rest.namedChildren) ch && this.node(ch, inner);
        else this.node(rest, inner);
      }
    });
    return true;
  }

  private modifiers(n: Node, ctx: Ctx, declIdx: number) {
    for (const m of n.namedChildren) {
      if (!m) continue;
      if (m.type === 'annotation') {
        const name = this.annotation(m, ctx);
        if (name) this.c.decls[declIdx]!.annotations.push(name);
      } else this.node(m, ctx);
    }
  }

  private supertypes(n: Node, ctx: Ctx, top: boolean) {
    for (const spec of n.namedChildren) {
      if (!spec) continue;
      for (const s of spec.namedChildren) {
        if (!s) continue;
        if (s.type === 'constructor_invocation') {
          const t = s.namedChildren.find((x) => x?.type === 'user_type');
          if (t) {
            this.userType(t, ctx, top ? 'extends' : 'type');
            this.c.q.super(ctx.decl, this.typeName(t), true);
          }
          for (const rest of s.namedChildren) if (rest && rest !== t) this.node(rest, ctx);
        } else if (s.type === 'user_type') {
          this.userType(s, ctx, top ? 'supertype' : 'type');
          this.c.q.super(ctx.decl, this.typeName(s), undefined);
        } else if (s.type === 'explicit_delegation') {
          const t = s.namedChildren.find((x) => x?.type === 'user_type');
          if (t) {
            this.userType(t, ctx, top ? 'supertype' : 'type');
            this.c.q.super(ctx.decl, this.typeName(t), false);
          }
          for (const rest of s.namedChildren) if (rest && rest !== t) this.node(rest, ctx);
        } else this.node(s, ctx);
      }
    }
  }

  /** Top-level `fun` / `val`: owned by the file facade, and recorded so imports of it resolve. */
  private topLevelMember(n: Node, ctx: Ctx) {
    const owner = this.c.facade(n);
    let name = n.childForFieldName('name')?.text;
    if (!name && n.type === 'property_declaration') {
      const v = n.namedChildren.find((x) => x?.type === 'variable_declaration');
      name = v?.namedChildren.find((x) => x?.type === 'identifier')?.text;
    }
    if (name) {
      const nm = unquote(name);
      if (!this.c.topLevel.includes(nm)) this.c.topLevel.push(nm);
    }
    let inner: Ctx = { owner, decl: -1, typeKind: 'type', m: ctx.m, depth: ctx.depth, lit: ctx.lit };
    if (ctx.m || ctx.lit) {
      // A local function or variable inside a top-level function's body.
      if (n.type === 'property_declaration' && ctx.m) for (const nm of ktPropertyNames(n)) ctx.m.locals.add(nm);
    } else if (n.type === 'function_declaration') {
      const fn = n.childForFieldName('name');
      if (fn) inner = { ...inner, m: this.c.q.method(owner, unquote(fn.text), fn, n.startPosition.row, n.endPosition.row, ktParams(n), false, false), depth: 0 };
    } else {
      for (const nm of ktPropertyNames(n)) this.c.q.field(owner, nm, false);
      this.c.q.span(owner, n);
    }
    this.children(n, inner);
  }

  /** `Foo`, `Outer.Inner<T>`: the dotted name is the reference, type arguments are walked. */
  private userType(n: Node, ctx: Ctx, kind: RefKind) {
    const parts: string[] = [];
    for (const ch of n.namedChildren) {
      if (!ch) continue;
      if (ch.type === 'identifier') parts.push(unquote(ch.text));
      else this.node(ch, { ...ctx, typeKind: 'type' });
    }
    if (parts.length) this.c.ref(ctx.owner, parts.join('.'), kind, n);
  }

  /** Returns the annotation's name as written. */
  private annotation(n: Node, ctx: Ctx): string | undefined {
    let name: string | undefined;
    for (const ch of n.namedChildren) {
      if (!ch) continue;
      if (ch.type === 'user_type' && !name) {
        name = this.typeName(ch);
        this.userType(ch, ctx, 'annotation');
      } else if (ch.type === 'constructor_invocation' && !name) {
        const t = ch.namedChildren.find((x) => x?.type === 'user_type');
        if (t) {
          name = this.typeName(t);
          this.userType(t, ctx, 'annotation');
        }
        for (const rest of ch.namedChildren) if (rest && rest !== t) this.node(rest, ctx);
      } else this.node(ch, ctx);
    }
    return name;
  }

  private typeName(userType: Node): string {
    return userType.namedChildren
      .filter((x): x is Node => x?.type === 'identifier')
      .map((x) => unquote(x.text))
      .join('.');
  }

  private call(n: Node, ctx: Ctx) {
    const named = n.namedChildren.filter((x): x is Node => !!x);
    const callee = named[0];
    if (callee?.type === 'identifier') {
      const name = unquote(callee.text);
      if (isTypeLike(name)) this.c.ref(ctx.owner, name, 'expr', callee);
      else if (!ALL_CAPS.test(name)) {
        this.c.ref(ctx.owner, name, 'call', callee);
        if (ctx.m) {
          ctx.m.ownCalls.add(name);
          ctx.m.calls.add(name);
        }
      }
    } else if (callee?.type === 'navigation_expression') {
      this.navigation(callee, ctx, true);
    } else if (callee) this.node(callee, ctx);
    for (const rest of named.slice(1)) this.node(rest, ctx);
  }

  /**
   * `Foo.bar`, `Outer.Inner.create()`, `com.x.Foo.run()`, `R.string.title`: the reference is everything up to the
   * last capitalised segment of the leading run. `repo.load()` gives only a possible top-level/extension `load` call.
   */
  private navigation(n: Node, ctx: Ctx, isCallee: boolean) {
    const segs = pureChain(n);
    if (segs) {
      chainRef(this.c, ctx.owner, segs, n, isCallee);
      if (ctx.m) chainUse(ctx.m, segs, isCallee);
      return;
    }
    const named = n.namedChildren.filter((x): x is Node => !!x);
    const receiver = named[0];
    const member = named[named.length - 1];
    if (receiver) this.node(receiver, ctx);
    for (const mid of named.slice(1, -1)) this.node(mid, ctx);
    if (member && member !== receiver) {
      if (member.type === 'identifier') {
        const name = unquote(member.text);
        if (isCallee && !CAPITALISED.test(name)) this.c.ref(ctx.owner, name, 'call', member);
        if (ctx.m) memberUse(ctx.m, name, isCallee, receiver?.type === 'this_expression');
      } else this.node(member, ctx);
    }
  }
}

const DECL_KEYWORDS = new Set(['class', 'interface', 'object']);

/** `internal interface E({ … })` read as nested infix / call expressions, flattened back into its words. */
function flattenPseudo(n: Node): Node[] {
  const named = n.namedChildren.filter((x): x is Node => !!x);
  if (n.type === 'infix_expression') return named.flatMap(flattenPseudo);
  if (n.type === 'call_expression' && (named[0]?.type === 'identifier' || named[0]?.type === 'call_expression')) return named.flatMap(flattenPseudo);
  if (n.type === 'annotated_lambda') return named.flatMap(flattenPseudo);
  return [n];
}

const PSEUDO_DECL_MODIFIERS = new Set(['annotation', 'data', 'enum', 'sealed', 'value', 'open', 'abstract', 'inner', 'private', 'internal', 'public', 'protected', 'fun', 'expect', 'actual', 'final']);

/** Identifiers that are names being declared, not uses. */
const SKIP_IDENTIFIER_PARENT_KT = new Set([
  'parameter', 'class_parameter', 'variable_declaration', 'enum_entry', 'type_parameter', 'label', 'import', 'package_header',
  'qualified_identifier', 'type_alias', 'function_declaration', 'class_declaration', 'object_declaration', 'companion_object',
  'lambda_parameters', 'multi_variable_declaration', 'getter', 'setter', 'value_argument',
]);

function kotlinKind(n: Node): DeclKind {
  if (n.type === 'object_declaration' || n.type === 'companion_object') return 'object';
  if (n.type === 'type_alias') return 'typealias';
  let iface = false;
  for (let i = 0; i < n.childCount; i++) {
    const ch = n.child(i);
    if (!ch) continue;
    if (!ch.isNamed && ch.type === 'interface') iface = true;
    if (ch.type === 'modifiers') {
      for (const m of ch.namedChildren) {
        if (m?.type !== 'class_modifier') continue;
        if (m.text === 'enum') return 'enum';
        if (m.text === 'annotation') return 'annotation';
      }
    }
  }
  return iface ? 'interface' : 'class';
}

/** Dotted segments when `n` is made only of identifiers (`a.b.C`), else undefined. */
function pureChain(n: Node): string[] | undefined {
  if (n.type === 'identifier') return [unquote(n.text)];
  if (n.type !== 'navigation_expression' && n.type !== 'field_access' && n.type !== 'scoped_identifier') return undefined;
  const named = n.namedChildren.filter((x): x is Node => !!x);
  if (named.length !== 2 || named[1]!.type !== 'identifier') return undefined;
  const left = pureChain(named[0]!);
  return left ? [...left, unquote(named[1]!.text)] : undefined;
}

function chainRef(c: Collector, owner: number, segs: string[], node: Node, isCallee: boolean) {
  const first = segs.findIndex(isTypeLike);
  if (first >= 0) {
    let end = first;
    while (end + 1 < segs.length && isTypeLike(segs[end + 1]!)) end++;
    // `Foo.Bar()` called: Bar may be a nested class or a function; keep the whole run, the resolver trims it.
    c.ref(owner, segs.slice(0, end + 1).join('.'), 'expr', node);
    return;
  }
  const last = segs[segs.length - 1]!;
  if (isCallee && !ALL_CAPS.test(last)) c.ref(owner, last, 'call', node);
}

const SKIP_IDENTIFIER_PARENT_JAVA = new Set([
  'variable_declarator', 'formal_parameter', 'catch_formal_parameter', 'enum_constant', 'labeled_statement', 'inferred_parameters',
  'lambda_expression', 'spread_parameter', 'resource', 'type_parameter', 'break_statement', 'continue_statement',
  'element_value_pair', 'package_declaration', 'import_declaration', 'module_declaration', 'record_pattern_component',
]);

const JAVA_DECLS: Record<string, DeclKind> = {
  class_declaration: 'class',
  interface_declaration: 'interface',
  enum_declaration: 'enum',
  record_declaration: 'record',
  annotation_type_declaration: 'annotation',
};

class JavaWalker {
  private readonly staticImports: { cls: string; line: number; node: Node }[] = [];

  constructor(private readonly c: Collector) {}

  file(root: Node) {
    for (const n of root.namedChildren) {
      if (!n) continue;
      if (n.type === 'package_declaration') {
        const id = n.namedChildren.find((x) => x?.type === 'scoped_identifier' || x?.type === 'identifier');
        this.c.pkg = (id?.text ?? '').replace(/\s+/g, '');
      } else if (n.type === 'import_declaration') this.importNode(n);
      else this.node(n, TOP);
    }
    // Static imports are almost always used; tie them to the first class so constants (not tracked as refs) still count.
    const first = this.c.decls.findIndex((d) => d.outer === -1);
    if (first >= 0) for (const s of this.staticImports) this.c.ref(first, s.cls, 'type', s.node);
  }

  private importNode(n: Node) {
    const id = n.namedChildren.find((x) => x?.type === 'scoped_identifier' || x?.type === 'identifier');
    if (!id) return;
    const name = id.text.replace(/\s+/g, '');
    const wildcard = n.namedChildren.some((x) => x?.type === 'asterisk');
    let isStatic = false;
    for (let i = 0; i < n.childCount; i++) if (n.child(i)?.type === 'static') isStatic = true;
    this.c.imports.push({ name, wildcard, isStatic: isStatic || undefined, line: n.startPosition.row + 1 });
    if (isStatic) {
      const cls = wildcard ? name : name.slice(0, name.lastIndexOf('.'));
      if (cls) this.staticImports.push({ cls, line: n.startPosition.row + 1, node: n });
    }
  }

  private node(n: Node, ctx: Ctx): void {
    ctx = flow(this.c, n, 'java', ctx);
    const kind = JAVA_DECLS[n.type];
    if (kind) return this.declaration(n, kind, ctx);
    switch (n.type) {
      case 'method_declaration': {
        const name = n.childForFieldName('name');
        if (!name || ctx.m || ctx.lit || ctx.decl < 0) break;
        const params = n.childForFieldName('parameters')?.namedChildren.filter((x) => x?.type === 'formal_parameter' || x?.type === 'spread_parameter').length ?? 0;
        const isStatic = javaModifier(n, 'static');
        const m = this.c.q.method(ctx.decl, name.text, name, n.startPosition.row, n.endPosition.row, params, isStatic, javaAnnotated(n, 'Override'));
        return this.children(n, { ...ctx, m, depth: 0 });
      }
      case 'field_declaration':
      case 'constant_declaration':
        if (!ctx.m && !ctx.lit && ctx.decl >= 0) {
          const isStatic = javaModifier(n, 'static') || n.type === 'constant_declaration' || this.c.decls[ctx.decl]!.kind === 'interface';
          for (const v of n.childrenForFieldName('declarator')) {
            const id = v.childForFieldName('name');
            if (id) this.c.q.field(ctx.decl, id.text, isStatic);
          }
        }
        break;
      case 'local_variable_declaration':
        if (ctx.m) for (const v of n.childrenForFieldName('declarator')) {
          const id = v.childForFieldName('name');
          if (id) ctx.m.locals.add(id.text);
        }
        break;
      case 'formal_parameter':
      case 'catch_formal_parameter':
      case 'spread_parameter':
      case 'enhanced_for_statement':
      case 'resource':
        if (ctx.m) {
          const id = n.childForFieldName('name') ?? n.namedChildren.find((x) => x?.type === 'variable_declarator')?.childForFieldName('name');
          if (id) ctx.m.locals.add(id.text);
        }
        break;
      case 'lambda_expression':
        if (ctx.m) {
          const ps = n.childForFieldName('parameters');
          if (ps?.type === 'identifier') ctx.m.locals.add(ps.text);
          else if (ps?.type === 'inferred_parameters') for (const id of ps.namedChildren) if (id) ctx.m.locals.add(id.text);
        }
        break;
      case 'object_creation_expression':
      case 'enum_constant':
        return this.children(n, { ...ctx, lit: true });
      case 'type_identifier': {
        if (n.text !== 'var') this.c.ref(ctx.owner, n.text, ctx.typeKind, n);
        return;
      }
      case 'scoped_type_identifier': {
        const name = scopedTypeName(n);
        if (name) this.c.ref(ctx.owner, name, ctx.typeKind, n);
        for (const ch of n.namedChildren) if (ch?.type === 'type_arguments') this.node(ch, { ...ctx, typeKind: 'type' });
        return;
      }
      case 'generic_type':
        for (const ch of n.namedChildren) {
          if (!ch) continue;
          this.node(ch, ch.type === 'type_arguments' ? { ...ctx, typeKind: 'type' } : ctx);
        }
        return;
      case 'type_arguments':
      case 'type_bound':
        for (const ch of n.namedChildren) if (ch) this.node(ch, { ...ctx, typeKind: 'type' });
        return;
      case 'type_parameter': {
        const id = n.namedChildren.find((x) => x?.type === 'type_identifier' || x?.type === 'identifier');
        if (id) this.c.typeParam(ctx.owner, id.text);
        for (const ch of n.namedChildren) if (ch && ch !== id) this.node(ch, ctx);
        return;
      }
      case 'marker_annotation':
      case 'annotation':
        this.annotation(n, ctx);
        return;
      case 'method_invocation': {
        const obj = n.childForFieldName('object');
        const name = n.childForFieldName('name');
        if (obj) {
          const segs = pureChain(obj);
          if (segs) {
            chainRef(this.c, ctx.owner, segs, obj, false);
            if (ctx.m) chainUse(ctx.m, segs, false);
          } else this.node(obj, ctx);
        } else if (name && !ALL_CAPS.test(name.text)) this.c.ref(ctx.owner, name.text, 'call', name);
        if (ctx.m && name) {
          ctx.m.calls.add(name.text);
          if (!obj || obj.type === 'this') ctx.m.ownCalls.add(name.text);
        }
        for (let i = 0; i < n.childCount; i++) {
          const ch = n.child(i);
          const f = n.fieldNameForChild(i);
          if (ch && ch.isNamed && f !== 'object' && f !== 'name') this.node(ch, ctx);
        }
        return;
      }
      case 'field_access': {
        const segs = pureChain(n);
        if (segs) {
          if (ctx.m) chainUse(ctx.m, segs, false);
          return chainRef(this.c, ctx.owner, segs, n, false);
        }
        const obj = n.childForFieldName('object');
        if (obj) this.node(obj, ctx);
        const field = n.childForFieldName('field');
        if (ctx.m && obj?.type === 'this' && field) ctx.m.thisUses.add(field.text);
        return;
      }
      case 'method_reference': {
        const first = n.namedChildren[0];
        if (first) {
          const segs = pureChain(first);
          if (segs) chainRef(this.c, ctx.owner, segs, first, false);
          else this.node(first, ctx);
        }
        return;
      }
      case 'identifier': {
        const skip = SKIP_IDENTIFIER_PARENT_JAVA.has(n.parent?.type ?? '');
        if (isTypeLike(n.text) && !skip) this.c.ref(ctx.owner, n.text, 'expr', n);
        else if (ctx.m && !skip) ctx.m.uses.add(n.text);
        return;
      }
    }
    this.children(n, ctx);
  }

  private children(n: Node, ctx: Ctx) {
    for (let i = 0; i < n.childCount; i++) {
      const ch = n.child(i);
      if (!ch || !ch.isNamed) continue;
      if (n.fieldNameForChild(i) === 'name') continue;
      this.node(ch, ctx);
    }
  }

  private declaration(n: Node, kind: DeclKind, ctx: Ctx) {
    const nameNode = n.childForFieldName('name');
    if (!nameNode) return this.children(n, ctx);
    const idx = this.c.declare(nameNode.text, kind, nameNode, ctx.decl, [n.startPosition.row, n.endPosition.row]);
    const top = ctx.decl === -1;
    const inner: Ctx = { owner: top ? idx : ctx.owner, decl: idx, typeKind: 'type' };
    this.c.within(idx, () => {
      for (let i = 0; i < n.childCount; i++) {
        const ch = n.child(i);
        if (!ch || !ch.isNamed) continue;
        const field = n.fieldNameForChild(i);
        if (field === 'name') continue;
        if (ch.type === 'modifiers') {
          for (const m of ch.namedChildren) {
            if (!m) continue;
            if (m.type === 'annotation' || m.type === 'marker_annotation') {
              const a = this.annotation(m, inner);
              if (a) this.c.decls[idx]!.annotations.push(a);
            } else this.node(m, inner);
          }
        } else if (field === 'superclass' || ch.type === 'superclass') {
          for (const t of javaTypeNames(ch)) this.c.q.super(idx, t, true);
          this.node(ch, { ...inner, typeKind: top ? 'extends' : 'type' });
        } else if (field === 'interfaces' || ch.type === 'super_interfaces') {
          for (const t of javaTypeNames(ch)) this.c.q.super(idx, t, false);
          this.node(ch, { ...inner, typeKind: top ? 'implements' : 'type' });
        } else if (ch.type === 'extends_interfaces') {
          for (const t of javaTypeNames(ch)) this.c.q.super(idx, t, false);
          this.node(ch, { ...inner, typeKind: top ? 'extends' : 'type' });
        } else {
          if (kind === 'record' && ch.type === 'formal_parameters') {
            for (const p of ch.namedChildren) {
              const id = p?.childForFieldName('name');
              if (id) this.c.q.field(idx, id.text, false);
            }
          }
          this.node(ch, inner);
        }
      }
    });
  }

  private annotation(n: Node, ctx: Ctx): string | undefined {
    const id = n.childForFieldName('name');
    const name = id?.text.replace(/\s+/g, '');
    if (id && name) this.c.ref(ctx.owner, name, 'annotation', id);
    const args = n.childForFieldName('arguments');
    if (args) this.node(args, ctx);
    return name;
  }
}

function scopedTypeName(n: Node): string {
  const parts: string[] = [];
  for (const ch of n.namedChildren) {
    if (!ch) continue;
    if (ch.type === 'type_identifier') parts.push(ch.text);
    else if (ch.type === 'scoped_type_identifier') parts.push(scopedTypeName(ch));
    else if (ch.type === 'generic_type') {
      const head = ch.namedChildren[0];
      if (head) parts.push(head.type === 'scoped_type_identifier' ? scopedTypeName(head) : head.text);
    }
  }
  return parts.join('.');
}

/** Adds `n`'s decision points for class metrics and returns the context for its children (one level deeper when it nests). */
function flow(c: Collector, n: Node, lang: Lang, ctx: Ctx): Ctx {
  const nest = c.q.flow(n, lang, ctx.m, ctx.decl >= 0 ? ctx.decl : ctx.owner);
  if (!nest || !ctx.m) return ctx;
  const depth = (ctx.depth ?? 0) + 1;
  if (depth > ctx.m.depth) ctx.m.depth = depth;
  return { ...ctx, depth };
}

/** `a.b.c` read in a method: `a` may be a field; a called last segment is a method name. */
function chainUse(m: MethodWork, segs: string[], isCallee: boolean) {
  const head = segs[0]!;
  if (head === 'this' && segs.length > 1) {
    const f = segs[1]!;
    if (isCallee && segs.length === 2) {
      m.ownCalls.add(f);
      m.calls.add(f);
    } else m.thisUses.add(f);
    return;
  }
  if (!CAPITALISED.test(head)) m.uses.add(head);
  const last = segs[segs.length - 1]!;
  if (isCallee && !CAPITALISED.test(last)) m.calls.add(last);
}

/** `x.name` where `x` is not a plain chain: `this.name` is a field (or an own method when called). */
function memberUse(m: MethodWork, name: string, isCallee: boolean, onThis: boolean) {
  if (isCallee) {
    if (CAPITALISED.test(name)) return;
    m.calls.add(name);
    if (onThis) m.ownCalls.add(name);
  } else if (onThis) m.thisUses.add(name);
}

function hasToken(n: Node, types: string[]): boolean {
  for (let i = 0; i < n.childCount; i++) {
    const ch = n.child(i);
    if (ch && !ch.isNamed && types.includes(ch.type)) return true;
  }
  return false;
}

function ktParams(fn: Node): number {
  const ps = fn.namedChildren.find((x) => x?.type === 'function_value_parameters');
  return ps ? ps.namedChildren.filter((x) => x?.type === 'parameter').length : 0;
}

function ktOverride(fn: Node): boolean {
  const mods = fn.namedChildren.find((x) => x?.type === 'modifiers');
  return !!mods?.namedChildren.some((m) => m?.type === 'member_modifier' && m.text === 'override');
}

/** Names a Kotlin property declares (`val a`, `val (a, b)`). */
function ktPropertyNames(n: Node): string[] {
  const out: string[] = [];
  for (const ch of n.namedChildren) {
    if (ch?.type === 'variable_declaration') {
      const id = ch.namedChildren.find((x) => x?.type === 'identifier');
      if (id) out.push(unquote(id.text));
    } else if (ch?.type === 'multi_variable_declaration') {
      for (const v of ch.namedChildren) {
        const id = v?.namedChildren.find((x) => x?.type === 'identifier');
        if (id) out.push(unquote(id.text));
      }
    }
  }
  return out;
}

function javaModifier(n: Node, word: string): boolean {
  const mods = n.namedChildren.find((x) => x?.type === 'modifiers');
  return !!mods && hasToken(mods, [word]);
}

function javaAnnotated(n: Node, name: string): boolean {
  const mods = n.namedChildren.find((x) => x?.type === 'modifiers');
  return !!mods?.namedChildren.some((m) => (m?.type === 'marker_annotation' || m?.type === 'annotation') && m.childForFieldName('name')?.text === name);
}

/** Type names in a Java `extends` / `implements` clause. */
function javaTypeNames(n: Node): string[] {
  const out: string[] = [];
  const visit = (t: Node) => {
    if (t.type === 'type_identifier') out.push(t.text);
    else if (t.type === 'scoped_type_identifier') out.push(scopedTypeName(t));
    else if (t.type === 'generic_type') {
      const head = t.namedChildren[0];
      if (head) out.push(head.type === 'scoped_type_identifier' ? scopedTypeName(head) : head.text);
    } else if (t.type === 'type_list') for (const ch of t.namedChildren) if (ch) visit(ch);
  };
  for (const ch of n.namedChildren) if (ch) visit(ch);
  return out;
}
