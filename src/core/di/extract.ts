import type { Node, Tree } from 'web-tree-sitter';
import type { DeclFacts, ImportFacts, Lang } from '@/core/code/facts';
import type { DiAnn, DiArg, DiClassFacts, DiCtor, DiFileFacts, DiMember, DiParam, DiType, KoinDef, KoinDefKind, KoinGet, KoinModuleFacts, KoinStartFacts } from './facts';

/**
 * Reads dependency-injection facts from a Java or Kotlin syntax tree: annotations with their arguments,
 * constructors and members of classes, and Koin DSL modules and lookups. Declarations are matched to the code
 * extractor's `decls` by name and line, so both sets of facts point at the same classes.
 */
/** Kotlin literal node → its type, for untyped Koin definitions like `single(named("url")) { "https://…" }`. */
const LITERAL_TYPE: Record<string, string> = {
  string_literal: 'String',
  multiline_string_literal: 'String',
  integer_literal: 'Int',
  long_literal: 'Long',
  real_literal: 'Double',
  boolean_literal: 'Boolean',
  character_literal: 'Char',
};

export function extractDi(lang: Lang, source: string, tree: Tree, decls: DeclFacts[], imports: ImportFacts[]): DiFileFacts | undefined {
  const out = new Out(source, decls);
  if (lang === 'kotlin') new KotlinDi(out, imports.some((i) => i.name.startsWith('org.koin'))).file(tree.rootNode);
  else new JavaDi(out).file(tree.rootNode);
  return out.finish();
}

const compact = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * Annotations that make a member matter for DI. Members carrying only others (`@Test`, `@Query`) are not kept;
 * qualifiers on a kept member are kept with it.
 */
const DI_MEMBER_ANNS = new Set([
  'Inject', 'Provides', 'Binds', 'BindsInstance', 'BindsOptionalOf', 'Multibinds', 'IntoSet', 'IntoMap', 'ElementsIntoSet',
  'Single', 'Singleton', 'Factory', 'Scoped', 'KoinViewModel', 'KoinWorker', 'Property',
]);
const isDiAnn = (a: DiAnn) => DI_MEMBER_ANNS.has(a.name.slice(a.name.lastIndexOf('.') + 1));
const unquote = (s: string) => (s.startsWith('`') && s.endsWith('`') ? s.slice(1, -1) : s);
const named = (n: Node | null | undefined): Node[] => (n ? n.namedChildren.filter((x): x is Node => !!x) : []);
const CLASS_LITERAL_KT = /([A-Za-z_][\w.]*)\s*::\s*class\b/g;
const CLASS_LITERAL_JAVA = /([A-Za-z_][\w.]*)\s*\.\s*class\b/g;

class Out {
  readonly classes: DiClassFacts[] = [];
  readonly koinModules: KoinModuleFacts[] = [];
  readonly koinStarts: KoinStartFacts[] = [];
  readonly koinUses: NonNullable<DiFileFacts['koinUses']> = [];
  private readonly lineText: Record<number, string> = {};
  private srcLines?: string[];
  private readonly declAt = new Map<string, number>();

  constructor(
    private readonly source: string,
    readonly decls: DeclFacts[],
  ) {
    decls.forEach((d, i) => this.declAt.set(`${d.line}:${d.name}`, i));
  }

  /** Decl index of a declaration whose name sits on `line`. */
  decl(name: string, line: number): number {
    return this.declAt.get(`${line}:${name}`) ?? -1;
  }

  facade(): number {
    return this.decls.findIndex((d) => d.kind === 'file');
  }

  line(n: Node): number {
    const line = n.startPosition.row + 1;
    if (!(line in this.lineText)) {
      this.srcLines ??= this.source.split('\n');
      const text = compact(this.srcLines[line - 1] ?? '');
      this.lineText[line] = text.length > 200 ? text.slice(0, 199) + '…' : text;
    }
    return line;
  }

  finish(): DiFileFacts | undefined {
    if (!this.classes.length && !this.koinModules.length && !this.koinStarts.length && !this.koinUses.length) return undefined;
    const out: DiFileFacts = { classes: this.classes, lines: this.lineText };
    if (this.koinModules.length) out.koinModules = this.koinModules;
    if (this.koinStarts.length) out.koinStarts = this.koinStarts;
    if (this.koinUses.length) out.koinUses = this.koinUses;
    return out;
  }
}

// ───────────────────────────── Kotlin ─────────────────────────────

const KOIN_DEFS: Record<string, KoinDefKind> = {
  single: 'single',
  factory: 'factory',
  scoped: 'scoped',
  viewModel: 'viewModel',
  worker: 'worker',
  fragment: 'fragment',
  singleOf: 'single',
  factoryOf: 'factory',
  scopedOf: 'scoped',
  viewModelOf: 'viewModel',
  workerOf: 'worker',
  fragmentOf: 'fragment',
};

/** Koin lookups. `viewModel` is a lookup outside a module (`by viewModel()`) and a definition inside one. */
const KOIN_GETS = new Set([
  'get', 'getOrNull', 'inject', 'injectOrNull', 'koinInject', 'koinViewModel', 'koinNavViewModel', 'koinActivityViewModel',
  'viewModel', 'activityViewModel', 'sharedViewModel', 'getViewModel', 'getActivityViewModel', 'getSharedViewModel', 'stateViewModel',
  'getStateViewModel', 'navGraphViewModel', 'koinNavGraphViewModel', 'viewModelForClass',
]);

const KOIN_STARTS = new Set(['startKoin', 'koinApplication', 'KoinApplication', 'KoinMultiplatformApplication', 'loadKoinModules', 'KoinIsolatedContext']);

const DECL_WORDS = new Set(['class', 'interface', 'object']);
const PSEUDO_MODS = new Set(['annotation', 'data', 'enum', 'sealed', 'value', 'open', 'abstract', 'inner', 'private', 'internal', 'public', 'protected', 'expect', 'actual', 'final']);

interface KCtx {
  /** Innermost declaration (decl index), -1 at top level. */
  decl: number;
  /** Top-level declaration owning what is found (file facade for top-level functions). */
  owner: number;
  cls?: DiClassFacts;
  module?: KoinModuleFacts;
  start?: KoinStartFacts;
  scope?: string;
  /** Name a `module { }` found here takes (the property or function it is assigned to). */
  nameHint?: string;
}

class KotlinDi {
  constructor(
    private readonly o: Out,
    /** The file imports Koin: bare `get()` / `inject()` calls are Koin lookups. */
    private readonly koin: boolean,
  ) {}

  file(root: Node) {
    this.list(named(root).filter((n) => n.type !== 'package_header' && n.type !== 'import' && n.type !== 'import_list'), { decl: -1, owner: this.o.facade() });
  }

  /**
   * Walks sibling statements. The grammar sometimes splits annotations from the declaration they belong to, e.g.
   * `@Named("x")` before `class Impl` comes back as an annotated `("x")` expression followed by a bare class; such
   * annotations are carried to the next declaration.
   */
  private list(nodes: Node[], ctx: KCtx) {
    let pending: DiAnn[] = [];
    for (const n of nodes) {
      if (n.type === 'annotated_expression') {
        const { anns, inner } = this.unwrapAnnotated(n);
        if (inner && this.pseudoDecl(inner, ctx, anns)) {
          pending = [];
          continue;
        }
        if (!inner || inner.type === 'parenthesized_expression' || inner.type === 'string_literal') {
          if (inner && anns.length) {
            const last = anns[anns.length - 1]!;
            last.args ??= [];
            const v = named(inner)[0] ?? inner;
            last.args.push(this.arg(v));
          }
          pending.push(...anns);
          continue;
        }
        pending = [];
        this.node(inner, ctx);
        continue;
      }
      this.node(n, ctx, pending);
      pending = [];
    }
  }

  private unwrapAnnotated(n: Node): { anns: DiAnn[]; inner?: Node } {
    const anns: DiAnn[] = [];
    let cur: Node | undefined = n;
    while (cur?.type === 'annotated_expression') {
      const parts = named(cur);
      for (const p of parts) if (p.type === 'annotation') anns.push(this.ann(p));
      const rest = parts.filter((p) => p.type !== 'annotation');
      cur = rest.length === 1 ? rest[0] : undefined;
    }
    return { anns, inner: cur };
  }

  private node(n: Node, ctx: KCtx, pending: DiAnn[] = []): void {
    switch (n.type) {
      case 'class_declaration':
      case 'object_declaration':
      case 'companion_object':
        return this.declaration(n, ctx, pending);
      case 'function_declaration':
        return this.fn(n, ctx, pending);
      case 'property_declaration':
        return this.prop(n, ctx, pending);
      case 'secondary_constructor':
        return this.secondaryCtor(n, ctx);
      case 'infix_expression':
        if (this.pseudoDecl(n, ctx, pending)) return;
        if (ctx.module && this.bindInfix(n, ctx)) return;
        break;
      case 'call_expression':
        return this.call(n, ctx);
      case 'binary_expression': {
        const g = genericQuirk(n);
        if (g) return this.genericCall(g, n, ctx);
        break;
      }
      case 'class_body':
      case 'enum_class_body':
      case 'statements':
      case 'block':
        return this.list(named(n), ctx);
      case 'lambda_literal':
        return this.list(named(n).filter((x) => x.type !== 'lambda_parameters'), ctx);
    }
    for (const ch of named(n)) this.node(ch, ctx);
  }

  private declaration(n: Node, ctx: KCtx, pending: DiAnn[]) {
    const nameNode = n.childForFieldName('name');
    const name = nameNode ? unquote(nameNode.text) : n.type === 'companion_object' ? 'Companion' : '';
    const idx = this.o.decl(name, (nameNode ?? n).startPosition.row + 1);
    if (idx < 0) {
      for (const ch of named(n)) this.node(ch, ctx);
      return;
    }
    const cls: DiClassFacts = { decl: idx };
    const anns = [...pending];
    let isAbstract = false;
    for (const ch of named(n)) {
      if (ch.type === 'modifiers') {
        for (const m of named(ch)) {
          if (m.type === 'annotation') anns.push(this.ann(m));
          else if (m.type === 'inheritance_modifier' && m.text === 'abstract') isAbstract = true;
        }
      }
    }
    if (anns.length) cls.anns = anns;
    if (isAbstract || this.o.decls[idx]!.kind === 'interface') cls.abstract = true;
    const inner: KCtx = { decl: idx, owner: ctx.decl === -1 ? idx : ctx.owner, cls };
    for (const ch of named(n)) {
      if (ch.type === 'primary_constructor') {
        const ctor = this.ctor(ch);
        if (ctor) (cls.ctors ??= []).push(ctor);
      } else if (ch.type === 'delegation_specifiers') {
        cls.supertypes = this.supertypes(ch);
        for (const s of named(ch)) for (const x of named(s)) if (x.type === 'constructor_invocation' || x.type === 'explicit_delegation') for (const a of named(x).slice(1)) this.node(a, inner);
      } else if (ch.type === 'class_body' || ch.type === 'enum_class_body') {
        this.list(named(ch), inner);
      }
    }
    if (cls.anns || cls.ctors || cls.members || cls.supertypes?.length) this.o.classes.push(cls);
  }

  /**
   * `@Qualifier annotation class Io` or `@Singleton @Component(…) interface AppComponent { … }` read as an infix
   * expression: rebuild the declaration from its words.
   */
  private pseudoDecl(n: Node, ctx: KCtx, anns: DiAnn[]): boolean {
    if (n.type !== 'infix_expression') return false;
    const tokens = flatten(n);
    const kw = tokens.findIndex((t) => t.type === 'identifier' && DECL_WORDS.has(t.text));
    if (kw < 0 || tokens[kw + 1]?.type !== 'identifier') return false;
    const mods = tokens.slice(0, kw).map((t) => (t.type === 'identifier' ? t.text : ''));
    if (!mods.every((m) => PSEUDO_MODS.has(m))) return false;
    const nameNode = tokens[kw + 1]!;
    const idx = this.o.decl(unquote(nameNode.text), nameNode.startPosition.row + 1);
    if (idx < 0) return false;
    const cls: DiClassFacts = { decl: idx };
    if (anns.length) cls.anns = anns;
    if (tokens[kw]!.text === 'interface' || mods.includes('abstract')) cls.abstract = true;
    const inner: KCtx = { decl: idx, owner: ctx.decl === -1 ? idx : ctx.owner, cls };
    for (const rest of tokens.slice(kw + 2)) {
      if (rest.type === 'lambda_literal') this.list(named(rest), inner);
      else this.node(rest, inner);
    }
    if (cls.anns || cls.ctors || cls.members) this.o.classes.push(cls);
    return true;
  }

  private supertypes(n: Node): string[] {
    const out: string[] = [];
    for (const spec of named(n)) {
      for (const s of named(spec)) {
        const t = s.type === 'user_type' ? s : named(s).find((x) => x.type === 'user_type');
        if (t) out.push(typeName(t));
      }
    }
    return out;
  }

  private ctor(n: Node): DiCtor | undefined {
    const anns: DiAnn[] = [];
    for (const ch of named(n)) if (ch.type === 'modifiers') for (const m of named(ch)) if (m.type === 'annotation') anns.push(this.ann(m));
    const paramsNode = named(n).find((x) => x.type === 'class_parameters');
    const params: DiParam[] = [];
    for (const p of named(paramsNode)) {
      if (p.type !== 'class_parameter') continue;
      const param = this.param(p);
      if (param) params.push(param);
    }
    if (!params.length && !anns.length) return undefined;
    const ctor: DiCtor = { line: this.o.line(n), params };
    if (anns.length) ctor.anns = anns;
    return ctor;
  }

  private secondaryCtor(n: Node, ctx: KCtx) {
    if (!ctx.cls) return;
    const anns: DiAnn[] = [];
    for (const ch of named(n)) if (ch.type === 'modifiers') for (const m of named(ch)) if (m.type === 'annotation') anns.push(this.ann(m));
    const params = this.fnParams(named(n).find((x) => x.type === 'function_value_parameters'), ctx);
    if (!params.length && !anns.length) return;
    const ctor: DiCtor = { line: this.o.line(n), params };
    if (anns.length) ctor.anns = anns;
    (ctx.cls.ctors ??= []).push(ctor);
  }

  /** `class_parameter` / `parameter`: name, type and annotations. */
  private param(p: Node, extraAnns: DiAnn[] = []): DiParam | undefined {
    const id = named(p).find((x) => x.type === 'identifier');
    if (!id) return undefined;
    const anns = [...extraAnns];
    for (const ch of named(p)) {
      if (ch.type === 'modifiers' || ch.type === 'parameter_modifiers') for (const m of named(ch)) if (m.type === 'annotation') anns.push(this.ann(m));
    }
    const t = named(p).find(isTypeNode);
    const param: DiParam = { name: unquote(id.text), line: this.o.line(id) };
    if (t) param.type = typeOf(t);
    if (anns.length) param.anns = anns;
    // A default value written inside the parameter (class parameters).
    const after = named(p).slice(named(p).indexOf(t ?? id) + 1).find((x) => !isTypeNode(x) && x.type !== 'modifiers');
    if (after && this.koin) {
      const g = this.koinGet(after);
      if (g) param.get = g;
    }
    return param;
  }

  private fnParams(n: Node | undefined, ctx: KCtx): DiParam[] {
    const out: DiParam[] = [];
    let mods: DiAnn[] = [];
    for (const ch of named(n)) {
      if (ch.type === 'parameter_modifiers') {
        for (const m of named(ch)) if (m.type === 'annotation') mods.push(this.ann(m));
      } else if (ch.type === 'parameter') {
        const p = this.param(ch, mods);
        mods = [];
        if (p) out.push(p);
      } else {
        // Default value of the parameter before it.
        const last = out[out.length - 1];
        const g = this.koin ? this.koinGet(ch) : undefined;
        if (last && g) last.get = g;
        else this.node(ch, ctx);
      }
    }
    return out;
  }

  private fn(n: Node, ctx: KCtx, pending: DiAnn[]) {
    const nameNode = n.childForFieldName('name');
    const name = nameNode ? unquote(nameNode.text) : '';
    const anns = [...pending];
    for (const ch of named(n)) if (ch.type === 'modifiers') for (const m of named(ch)) if (m.type === 'annotation') anns.push(this.ann(m));
    const owner = ctx.decl === -1 ? this.o.facade() : ctx.owner;
    const fnCtx: KCtx = { ...ctx, owner, nameHint: name };
    const params = this.fnParams(named(n).find((x) => x.type === 'function_value_parameters'), fnCtx);
    const children = named(n);
    const pIdx = children.findIndex((x) => x.type === 'function_value_parameters');
    const body = children.find((x) => x.type === 'function_body');
    // `fun vm(repo: Repo) = MainViewModel(repo)`: no return type written, the constructor call tells it.
    const ret = children.slice(pIdx + 1).find(isTypeNode) ?? constructedType(body);
    for (const p of params) if (p.get) this.use(owner, p.get, p.name, p.type);
    if (ctx.cls && ctx.decl >= 0 && (anns.some(isDiAnn) || params.some((p) => p.anns?.some(isDiAnn)) || (ctx.cls.anns && !body))) {
      const m: DiMember = { kind: 'fun', name, line: this.o.line(nameNode ?? n) };
      if (anns.length) m.anns = anns;
      if (params.length) m.params = params;
      if (ret) m.type = 'name' in ret ? ret : typeOf(ret);
      if (!body) m.abstract = true;
      (ctx.cls.members ??= []).push(m);
    }
    if (body) this.node(body, { ...fnCtx, cls: undefined, decl: ctx.decl === -1 ? -1 : ctx.decl });
  }

  private prop(n: Node, ctx: KCtx, pending: DiAnn[]) {
    const v = named(n).find((x) => x.type === 'variable_declaration');
    const id = named(v).find((x) => x.type === 'identifier');
    const name = id ? unquote(id.text) : '';
    const t = named(v).find(isTypeNode);
    const type = t ? typeOf(t) : undefined;
    const anns = [...pending];
    for (const ch of named(n)) if (ch.type === 'modifiers') for (const m of named(ch)) if (m.type === 'annotation') anns.push(this.ann(m));
    const owner = ctx.decl === -1 ? this.o.facade() : ctx.owner;
    let get: KoinGet | undefined;
    const delegate = named(n).find((x) => x.type === 'property_delegate');
    if (delegate && this.koin) get = this.koinGet(named(delegate)[0]);
    const init = named(n).find((x) => x !== v && x.type !== 'modifiers' && x.type !== 'property_delegate' && x.type !== 'getter' && x.type !== 'setter' && !isTypeNode(x));
    if (!get && init && this.koin) get = this.koinGet(init);
    if (get) this.use(owner, get, name, type);
    if (ctx.cls && ctx.decl >= 0 && anns.some(isDiAnn)) {
      const m: DiMember = { kind: 'prop', name, line: this.o.line(id ?? n) };
      m.anns = anns;
      if (type) m.type = type;
      const getter = named(n).find((x) => x.type === 'getter');
      if (!init && !getter && !delegate) m.abstract = true;
      if (get) m.get = get;
      (ctx.cls.members ??= []).push(m);
    }
    const sub: KCtx = { ...ctx, owner, nameHint: name };
    if (init && !get) this.node(init, sub);
    for (const g of named(n).filter((x) => x.type === 'getter')) this.node(g, sub);
  }

  private use(owner: number, get: KoinGet, target: string, declared?: DiType) {
    if (owner < 0) return;
    const g = !get.type && declared && !GENERIC_WRAPPERS.has(declared.name) ? { ...get, type: declared } : get;
    this.o.koinUses.push({ owner, get: g, ...(target ? { target } : {}) });
  }

  /** The Koin lookup `n` is, if any (also through the `inject<Foo>(…)` misparse). */
  private koinGet(n: Node | undefined): KoinGet | undefined {
    if (!n) return undefined;
    if (n.type === 'call_expression') {
      const [callee] = named(n);
      if (callee?.type !== 'identifier' || !KOIN_GETS.has(callee.text)) return undefined;
      return this.getFrom(callee.text, n, named(n).find((x) => x.type === 'type_arguments'), named(n).find((x) => x.type === 'value_arguments'));
    }
    if (n.type === 'binary_expression') {
      const g = genericQuirk(n);
      if (g && KOIN_GETS.has(g.name)) return this.getFrom(g.name, n, undefined, g.rest, g.type);
    }
    return undefined;
  }

  private getFrom(fn: string, n: Node, typeArgs: Node | undefined, args: Node | undefined, type?: DiType): KoinGet {
    const g: KoinGet = { fn, line: this.o.line(n) };
    const t = type ?? (typeArgs ? typeArgList(typeArgs)[0] : undefined);
    if (t) g.type = t;
    const q = args ? this.qualifierIn(args) : undefined;
    if (q) g.qualifier = q;
    return g;
  }

  /** `named("x")`, `named<T>()`, `qualifier<T>()`, `StringQualifier("x")` passed as an argument. */
  private qualifierIn(args: Node): string | undefined {
    const stack = [args];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur.type === 'call_expression') {
        const [callee] = named(cur);
        const nm = callee?.type === 'identifier' ? callee.text : '';
        if (nm === 'named' || nm === 'qualifier' || nm === 'StringQualifier' || nm === 'TypeQualifier') {
          const ta = named(cur).find((x) => x.type === 'type_arguments');
          if (ta) return `Named(${typeArgList(ta)[0]?.name ?? '?'})`;
          const s = stringIn(cur);
          if (s !== undefined) return `Named(${s})`;
          const cls = cur.text.match(/([A-Za-z_][\w.]*)::class/);
          if (cls) return `Named(${cls[1]})`;
        }
        // Don't look into nested lookups: their qualifier is theirs.
        if (nm && KOIN_GETS.has(nm)) continue;
      }
      if (cur.type === 'lambda_literal' || cur.type === 'annotated_lambda') continue;
      stack.push(...named(cur));
    }
    return undefined;
  }

  private call(n: Node, ctx: KCtx) {
    const parts = named(n);
    const callee = parts[0];
    const typeArgs = parts.find((x) => x.type === 'type_arguments');
    const args = parts.find((x) => x.type === 'value_arguments');
    const lambda = parts.find((x) => x.type === 'annotated_lambda');
    const name = callee?.type === 'identifier' ? callee.text : '';

    if (name === 'module' && lambda && (this.koin || ctx.module)) {
      const mod: KoinModuleFacts = { name: ctx.nameHint ?? `module@${n.startPosition.row + 1}`, line: this.o.line(n), owner: ctx.owner, defs: [], includes: [] };
      this.o.koinModules.push(mod);
      this.lambdaBody(lambda, { ...ctx, module: mod, nameHint: undefined, scope: undefined });
      if (ctx.start) ctx.start.modules.push(mod.name);
      return;
    }
    if (ctx.module) {
      if (KOIN_DEFS[name]) {
        this.def(name, n, ctx);
        return;
      }
      if (name === 'includes') {
        for (const a of named(args)) ctx.module.includes.push(...moduleNames(a));
        return;
      }
      if (name === 'scope' && lambda) {
        const t = typeArgs ? typeArgList(typeArgs)[0]?.name : args ? this.qualifierIn(args) : undefined;
        this.lambdaBody(lambda, { ...ctx, scope: t ?? '?' });
        return;
      }
      if (callee?.type === 'call_expression' && lambda) {
        // `single(named("x")) { Impl() }`: the grammar reads the definition lambda as following a call.
        const inner = named(callee);
        const fn = inner[0];
        if (fn?.type === 'identifier' && KOIN_DEFS[fn.text] && !fn.text.endsWith('Of')) {
          const ta = inner.find((x) => x.type === 'type_arguments');
          this.defFrom(fn.text, n, ta ? typeArgList(ta)[0] : undefined, inner.find((x) => x.type === 'value_arguments'), lambda, ctx);
          return;
        }
        // `singleOf(::Impl) { bind<Foo>() }`: the options lambda follows the call.
        const def = this.defOf(callee, ctx);
        if (def) {
          this.options('withOptions', undefined, undefined, lambda, def);
          return;
        }
      }
      if (callee?.type === 'navigation_expression') {
        // `single { … }.bind<Foo>()`, `singleOf(::Impl).withOptions { … }`.
        const segs = named(callee);
        const member = segs[segs.length - 1];
        const recv = segs[0];
        if (recv && member?.type === 'identifier') {
          const def = this.defOf(recv, ctx);
          if (def) {
            this.options(member.text, typeArgs, args, lambda, def);
            return;
          }
        }
      }
    }
    if (KOIN_STARTS.has(name) && (this.koin || ctx.module)) {
      const start: KoinStartFacts = { line: this.o.line(n), owner: ctx.owner, modules: [] };
      if (typeArgs && name === 'startKoin') start.configuration = true;
      this.o.koinStarts.push(start);
      if (name === 'loadKoinModules') for (const a of named(args)) start.modules.push(...moduleNames(a));
      if (lambda) this.lambdaBody(lambda, { ...ctx, start, nameHint: undefined });
      for (const a of named(args)) this.node(a, { ...ctx, start });
      return;
    }
    if (ctx.start && name === 'modules') {
      for (const a of named(args)) {
        const before = this.o.koinModules.length;
        this.node(a, ctx);
        if (this.o.koinModules.length === before) ctx.start.modules.push(...moduleNames(a));
      }
      return;
    }
    if (this.koin && KOIN_GETS.has(name) && !ctx.module) {
      const g = this.getFrom(name, n, typeArgs, args);
      if (ctx.owner >= 0) this.o.koinUses.push({ owner: ctx.owner, get: g });
      for (const a of named(args)) this.node(a, ctx);
      return;
    }
    for (const ch of parts) this.node(ch, ctx.nameHint ? { ...ctx, nameHint: undefined } : ctx);
  }

  /** `scope<T> { … }` and `inject<T>(…)` read as comparisons. */
  private genericCall(g: GenericQuirk, n: Node, ctx: KCtx) {
    if (ctx.module && g.name === 'scope' && g.rest?.type === 'lambda_literal') {
      this.list(named(g.rest).filter((x) => x.type !== 'lambda_parameters'), { ...ctx, scope: g.type.name });
      return;
    }
    if (ctx.module && KOIN_DEFS[g.name]) {
      const rest = g.rest;
      const lambda = rest?.type === 'lambda_literal' || rest?.type === 'annotated_lambda' ? rest : undefined;
      this.defFrom(g.name, n, g.type, lambda ? undefined : rest, lambda, ctx);
      return;
    }
    if (KOIN_STARTS.has(g.name) && this.koin) {
      const start: KoinStartFacts = { line: this.o.line(n), owner: ctx.owner, modules: [], configuration: true };
      this.o.koinStarts.push(start);
      if (g.rest?.type === 'lambda_literal') this.lambdaBody(g.rest, { ...ctx, start, nameHint: undefined });
      return;
    }
    if (this.koin && KOIN_GETS.has(g.name) && !ctx.module) {
      const get = this.getFrom(g.name, n, undefined, g.rest, g.type);
      if (ctx.owner >= 0) this.o.koinUses.push({ owner: ctx.owner, get });
      return;
    }
    for (const ch of named(n)) this.node(ch, ctx);
  }

  private lambdaBody(lambda: Node, ctx: KCtx) {
    const lit = lambda.type === 'lambda_literal' ? lambda : named(lambda).find((x) => x.type === 'lambda_literal');
    if (lit) this.list(named(lit).filter((x) => x.type !== 'lambda_parameters'), ctx);
  }

  /** `single { … } bind Foo::class`, `factoryOf(::Impl) binds arrayOf(A::class, B::class)`. */
  private bindInfix(n: Node, ctx: KCtx): boolean {
    const parts = named(n);
    if (parts.length !== 3 || parts[1]!.type !== 'identifier') return false;
    const op = parts[1]!.text;
    if (op !== 'bind' && op !== 'binds' && op !== 'withOptions' && op !== 'onClose') return false;
    const def = this.defOf(parts[0]!, ctx);
    if (!def) return false;
    if (op === 'bind' || op === 'binds') def.binds.push(...classLiterals(parts[2]!.text, CLASS_LITERAL_KT));
    else if (op === 'withOptions') this.options(op, undefined, undefined, parts[2], def);
    return true;
  }

  /** The definition `n` makes (walking it), or undefined when it is not one. */
  private defOf(n: Node, ctx: KCtx): KoinDef | undefined {
    if (n.type === 'infix_expression') {
      const before = ctx.module!.defs.length;
      if (this.bindInfix(n, ctx)) return ctx.module!.defs[before] ?? ctx.module!.defs[ctx.module!.defs.length - 1];
      return undefined;
    }
    if (n.type === 'call_expression') {
      const [callee] = named(n);
      if (callee?.type === 'identifier' && KOIN_DEFS[callee.text]) return this.def(callee.text, n, ctx);
      if (callee?.type === 'navigation_expression') {
        const before = ctx.module!.defs.length;
        this.call(n, ctx);
        return ctx.module!.defs.length > before ? ctx.module!.defs[before] : undefined;
      }
    }
    return undefined;
  }

  private def(name: string, n: Node, ctx: KCtx): KoinDef {
    const parts = named(n);
    const typeArgs = parts.find((x) => x.type === 'type_arguments');
    return this.defFrom(name, n, typeArgs ? typeArgList(typeArgs)[0] : undefined, parts.find((x) => x.type === 'value_arguments'), parts.find((x) => x.type === 'annotated_lambda'), ctx);
  }

  private defFrom(name: string, n: Node, type: DiType | undefined, args: Node | undefined, lambda: Node | undefined, ctx: KCtx): KoinDef {
    const def: KoinDef = { kind: KOIN_DEFS[name]!, line: this.o.line(n), gets: [], binds: [] };
    if (type) def.type = type;
    if (ctx.scope) def.scope = ctx.scope;
    const q = args ? this.qualifierIn(args) : undefined;
    if (q) def.qualifier = q;
    if (name.endsWith('Of')) {
      const ref = named(args).map((a) => named(a)[0]).find((x) => x?.type === 'callable_reference');
      const id = ref ? named(ref).filter((x) => x.type === 'identifier' || x.type === 'user_type' || x.type === 'navigation_expression').pop() : undefined;
      if (id) {
        def.ctor = id.text.replace(/\s+/g, '');
        def.allParams = true;
      }
      if (lambda) this.options('withOptions', undefined, undefined, lambda, def);
    } else if (lambda) {
      this.definitionLambda(lambda, def);
    } else if (def.type && !args?.namedChildCount) {
      // Koin compiler plugin: `single<Impl>()` builds Impl from its constructor.
      def.ctor = def.type.name;
      def.allParams = true;
    }
    ctx.module!.defs.push(def);
    return def;
  }

  /** The `{ Impl(get(), get(named("x"))) }` lambda: which class it builds and what it looks up. */
  private definitionLambda(lambda: Node, def: KoinDef) {
    const lit = lambda.type === 'lambda_literal' ? lambda : named(lambda).find((x) => x.type === 'lambda_literal');
    const stmts = named(lit).filter((x) => x.type !== 'lambda_parameters');
    const last = stmts[stmts.length - 1];
    const used = new Set<Node['id']>();
    // A literal value: its type is plain to see.
    const literal = last && LITERAL_TYPE[last.type];
    if (literal && !def.type) def.type = { name: literal };
    if (last?.type === 'call_expression') {
      const [callee] = named(last);
      const ctorName = callee?.type === 'identifier' || callee?.type === 'navigation_expression' ? callee.text.replace(/\s+/g, '') : '';
      const simple = ctorName.slice(ctorName.lastIndexOf('.') + 1);
      if (/^[A-Z]/.test(simple) && !named(last).some((x) => x.type === 'annotated_lambda')) {
        def.ctor = ctorName;
        const positional: (KoinGet | null)[] = [];
        for (const a of named(named(last).find((x) => x.type === 'value_arguments'))) {
          const parts = named(a);
          const isNamed = parts.length === 2 && parts[0]!.type === 'identifier' && hasToken(a, '=');
          const expr = parts[parts.length - 1];
          const g = this.koinGet(expr);
          if (g && expr) used.add(expr.id);
          if (isNamed) {
            if (g) (def.named ??= {})[parts[0]!.text] = g;
          } else positional.push(g ?? null);
        }
        if (positional.some(Boolean) || def.named) def.args = positional;
      }
    }
    // Every other lookup in the lambda.
    const stack = [...stmts];
    while (stack.length) {
      const cur = stack.pop()!;
      if (used.has(cur.id)) continue;
      const g = this.koinGet(cur);
      if (g) {
        def.gets.push(g);
        continue;
      }
      stack.push(...named(cur));
    }
  }

  /** `bind<Foo>()`, `named("x")`, `withOptions { bind<Foo>(); qualifier = named("x") }`. */
  private options(op: string, typeArgs: Node | undefined, args: Node | undefined, lambda: Node | undefined, def: KoinDef) {
    if (op === 'bind' || op === 'binds') {
      if (typeArgs) for (const t of typeArgList(typeArgs)) def.binds.push(t.name);
      if (args) def.binds.push(...classLiterals(args.text, CLASS_LITERAL_KT));
    } else if (op === 'named') {
      const s = args ? stringIn(args) : undefined;
      const t = typeArgs ? typeArgList(typeArgs)[0]?.name : undefined;
      if (s !== undefined || t) def.qualifier = `Named(${s ?? t})`;
    }
    if (!lambda) return;
    const stack = [lambda];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur.type === 'call_expression') {
        const [callee] = named(cur);
        const nm = callee?.type === 'identifier' ? callee.text : '';
        if (nm === 'bind' || nm === 'binds' || nm === 'named') {
          this.options(nm, named(cur).find((x) => x.type === 'type_arguments'), named(cur).find((x) => x.type === 'value_arguments'), undefined, def);
          continue;
        }
      }
      if (cur.type === 'assignment' && /^\s*qualifier\s*=/.test(cur.text)) {
        const q = this.qualifierIn(cur);
        if (q) def.qualifier = q;
        continue;
      }
      stack.push(...named(cur));
    }
  }

  ann(n: Node): DiAnn {
    let name = '';
    const args: DiArg[] = [];
    for (const ch of named(n)) {
      if (ch.type === 'user_type' && !name) name = typeName(ch);
      else if (ch.type === 'constructor_invocation' && !name) {
        const t = named(ch).find((x) => x.type === 'user_type');
        if (t) name = typeName(t);
        for (const a of named(named(ch).find((x) => x.type === 'value_arguments'))) {
          const parts = named(a);
          const isNamed = parts.length >= 2 && parts[0]!.type === 'identifier' && hasToken(a, '=');
          const v = parts[parts.length - 1];
          if (!v) continue;
          const arg = this.arg(v);
          if (isNamed) arg.name = parts[0]!.text;
          args.push(arg);
        }
      }
    }
    return args.length ? { name, args } : { name };
  }

  arg(v: Node): DiArg {
    const text = compact(v.text);
    const arg: DiArg = { text: text.length > 120 ? text.slice(0, 119) + '…' : text };
    const classes = classLiterals(v.text, CLASS_LITERAL_KT);
    if (classes.length) arg.classes = classes;
    const strings: string[] = [];
    const stack = [v];
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur.type === 'string_literal') strings.push(named(cur).filter((x) => x.type === 'string_content').map((x) => x.text).join(''));
      else stack.push(...named(cur));
    }
    if (strings.length) arg.strings = strings.reverse();
    return arg;
  }
}

interface GenericQuirk {
  name: string;
  type: DiType;
  /** What followed `>`: parenthesized arguments or a lambda. */
  rest?: Node;
}

/** `inject<Foo>(x)` / `scope<T> { }` parsed as `(inject < Foo) > (x)`. */
function genericQuirk(n: Node): GenericQuirk | undefined {
  if (n.type !== 'binary_expression') return undefined;
  const left = n.childForFieldName('left');
  const right = n.childForFieldName('right');
  if (left?.type !== 'binary_expression' || !hasToken(n, '>') || !hasToken(left, '<')) return undefined;
  const name = left.childForFieldName('left');
  const type = left.childForFieldName('right');
  if (name?.type !== 'identifier' || !type || !/^[A-Za-z_][\w.]*$/.test(type.text.replace(/\s+/g, ''))) return undefined;
  return { name: name.text, type: { name: type.text.replace(/\s+/g, '') }, rest: right ?? undefined };
}

function hasToken(n: Node, tok: string): boolean {
  for (let i = 0; i < n.childCount; i++) {
    const c = n.child(i);
    if (c && !c.isNamed && c.type === tok) return true;
  }
  return false;
}

function flatten(n: Node): Node[] {
  const parts = named(n);
  if (n.type === 'infix_expression') return parts.flatMap(flatten);
  if (n.type === 'call_expression' && (parts[0]?.type === 'identifier' || parts[0]?.type === 'call_expression')) return parts.flatMap(flatten);
  if (n.type === 'annotated_lambda') return parts.flatMap(flatten);
  return [n];
}

const TYPE_NODES = new Set(['user_type', 'nullable_type', 'function_type', 'parenthesized_type', 'non_nullable_type', 'definitely_non_nullable_type']);
const isTypeNode = (n: Node) => TYPE_NODES.has(n.type);

/** Generic types whose argument is the real type when Koin infers it from a declaration. */
const GENERIC_WRAPPERS = new Set(['Lazy']);

function typeName(userType: Node): string {
  return named(userType)
    .filter((x) => x.type === 'identifier')
    .map((x) => unquote(x.text))
    .join('.');
}

function typeOf(n: Node): DiType {
  switch (n.type) {
    case 'nullable_type':
    case 'parenthesized_type':
    case 'non_nullable_type':
    case 'definitely_non_nullable_type': {
      const inner = named(n).find(isTypeNode);
      return inner ? typeOf(inner) : { name: compact(n.text) };
    }
    case 'user_type': {
      const t: DiType = { name: typeName(n) };
      // Type arguments may sit on any segment (`Outer<A>.Inner<B>`); keep the last ones.
      const ta = named(n).filter((x) => x.type === 'type_arguments').pop();
      if (ta) t.args = typeArgList(ta);
      return t;
    }
    case 'function_type':
      return { name: compact(n.text) };
    default:
      return { name: compact(n.text) };
  }
}

function typeArgList(ta: Node): DiType[] {
  const out: DiType[] = [];
  for (const p of named(ta)) {
    if (p.type !== 'type_projection') {
      if (isTypeNode(p)) out.push(typeOf(p));
      continue;
    }
    const t = named(p).find(isTypeNode);
    out.push(t ? typeOf(t) : { name: '*' });
  }
  return out;
}

/** The class an expression body builds, `= Foo(…)`. */
function constructedType(body: Node | undefined): DiType | undefined {
  const expr = named(body)[0];
  if (expr?.type !== 'call_expression') return undefined;
  const [callee] = named(expr);
  if (!callee || (callee.type !== 'identifier' && callee.type !== 'navigation_expression')) return undefined;
  const name = callee.text.replace(/\s+/g, '');
  return /^[A-Z]/.test(name.slice(name.lastIndexOf('.') + 1)) && /^[\w.]+$/.test(name) ? { name } : undefined;
}

function stringIn(n: Node): string | undefined {
  const stack = [n];
  while (stack.length) {
    const cur = stack.shift()!;
    if (cur.type === 'string_literal') return named(cur).filter((x) => x.type === 'string_content').map((x) => x.text).join('');
    stack.push(...named(cur));
  }
  return undefined;
}

function classLiterals(text: string, re: RegExp): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(re)) out.push(m[1]!.replace(/\s+/g, ''));
  return out;
}

/** Module names passed to `includes(…)` / `modules(…)`: identifiers, `a.b`, calls `fooModule()`, `listOf(a, b)`. */
function moduleNames(n: Node): string[] {
  const v = n.type === 'value_argument' ? named(n)[named(n).length - 1] : n;
  if (!v) return [];
  if (v.type === 'identifier' || v.type === 'navigation_expression') return [v.text.replace(/\s+/g, '')];
  if (v.type === 'call_expression') {
    const [callee] = named(v);
    const nm = callee?.text.replace(/\s+/g, '') ?? '';
    if (nm === 'listOf' || nm === 'arrayOf' || nm === 'setOf' || nm === 'mutableListOf') return named(named(v).find((x) => x.type === 'value_arguments')).flatMap(moduleNames);
    return nm ? [nm] : [];
  }
  if (v.type === 'additive_expression' || v.type === 'collection_literal') return named(v).flatMap(moduleNames);
  if (v.type === 'spread_expression' || v.type === 'parenthesized_expression') return named(v).flatMap(moduleNames);
  return [];
}

// ───────────────────────────── Java ─────────────────────────────

const JAVA_DECL_TYPES = new Set(['class_declaration', 'interface_declaration', 'enum_declaration', 'record_declaration', 'annotation_type_declaration']);

class JavaDi {
  constructor(private readonly o: Out) {}

  file(root: Node) {
    for (const n of named(root)) if (JAVA_DECL_TYPES.has(n.type)) this.declaration(n);
  }

  private declaration(n: Node) {
    const nameNode = n.childForFieldName('name');
    if (!nameNode) return;
    const idx = this.o.decl(nameNode.text, nameNode.startPosition.row + 1);
    const cls: DiClassFacts = { decl: idx };
    const mods = named(n).find((x) => x.type === 'modifiers');
    const anns = this.anns(mods);
    if (anns.length) cls.anns = anns;
    if (n.type === 'interface_declaration' || /\babstract\b/.test(mods?.text ?? '')) cls.abstract = true;
    const supers: string[] = [];
    for (const ch of named(n)) {
      if (ch.type === 'superclass' || ch.type === 'super_interfaces' || ch.type === 'extends_interfaces') {
        const stack = [ch];
        while (stack.length) {
          const cur = stack.pop()!;
          if (cur.type === 'type_identifier' || cur.type === 'scoped_type_identifier') supers.push(cur.text.replace(/\s+/g, ''));
          else if (cur.type === 'generic_type') {
            const head = named(cur)[0];
            if (head) supers.push(head.text.replace(/\s+/g, ''));
          } else stack.push(...named(cur));
        }
      }
    }
    if (supers.length) cls.supertypes = supers;
    const body = n.childForFieldName('body');
    const ctors: DiCtor[] = [];
    for (const m of named(body)) {
      if (JAVA_DECL_TYPES.has(m.type)) {
        this.declaration(m);
        continue;
      }
      const mAnns = this.anns(named(m).find((x) => x.type === 'modifiers'));
      if (m.type === 'constructor_declaration') {
        const params = this.params(m.childForFieldName('parameters'));
        const ctor: DiCtor = { line: this.o.line(m), params };
        if (mAnns.length) ctor.anns = mAnns;
        if (params.length || mAnns.length) ctors.push(ctor);
      } else if (m.type === 'method_declaration') {
        if (!mAnns.some(isDiAnn) && !(cls.anns && !m.childForFieldName('body'))) continue;
        const name = m.childForFieldName('name')?.text ?? '';
        const t = m.childForFieldName('type');
        const member: DiMember = { kind: 'fun', name, line: this.o.line(m.childForFieldName('name') ?? m) };
        if (mAnns.length) member.anns = mAnns;
        const params = this.params(m.childForFieldName('parameters'));
        if (params.length) member.params = params;
        if (t && t.type !== 'void_type') member.type = javaType(t);
        if (!m.childForFieldName('body')) member.abstract = true;
        (cls.members ??= []).push(member);
      } else if (m.type === 'field_declaration' && mAnns.some(isDiAnn)) {
        const t = m.childForFieldName('type');
        const d = m.childForFieldName('declarator');
        const name = d?.childForFieldName('name')?.text ?? '';
        const member: DiMember = { kind: 'prop', name, line: this.o.line(d ?? m), anns: mAnns };
        if (t) member.type = javaType(t);
        (cls.members ??= []).push(member);
      }
    }
    if (ctors.length) cls.ctors = ctors;
    if (idx >= 0 && (cls.anns || cls.ctors || cls.members || cls.supertypes)) this.o.classes.push(cls);
  }

  private params(n: Node | null): DiParam[] {
    const out: DiParam[] = [];
    for (const p of named(n)) {
      if (p.type !== 'formal_parameter' && p.type !== 'spread_parameter') continue;
      const name = p.childForFieldName('name')?.text ?? named(p).filter((x) => x.type === 'identifier').pop()?.text ?? '';
      const t = p.childForFieldName('type');
      const param: DiParam = { name, line: this.o.line(p) };
      if (t) param.type = javaType(t);
      const anns = this.anns(named(p).find((x) => x.type === 'modifiers'));
      if (anns.length) param.anns = anns;
      out.push(param);
    }
    return out;
  }

  private anns(mods: Node | undefined): DiAnn[] {
    const out: DiAnn[] = [];
    for (const m of named(mods)) {
      if (m.type !== 'annotation' && m.type !== 'marker_annotation') continue;
      const name = (m.childForFieldName('name')?.text ?? '').replace(/\s+/g, '');
      const a: DiAnn = { name };
      const argList = m.childForFieldName('arguments');
      if (argList) {
        const args: DiArg[] = [];
        for (const v of named(argList)) {
          if (v.type === 'element_value_pair') {
            const key = v.childForFieldName('key')?.text;
            const value = v.childForFieldName('value');
            if (value) args.push({ ...this.arg(value), ...(key ? { name: key } : {}) });
          } else args.push(this.arg(v));
        }
        if (args.length) a.args = args;
      }
      out.push(a);
    }
    return out;
  }

  private arg(v: Node): DiArg {
    const text = compact(v.text);
    const arg: DiArg = { text: text.length > 120 ? text.slice(0, 119) + '…' : text };
    const classes = classLiterals(v.text, CLASS_LITERAL_JAVA);
    if (classes.length) arg.classes = classes;
    const strings = [...v.text.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
    if (strings.length) arg.strings = strings;
    return arg;
  }
}

function javaType(n: Node): DiType {
  switch (n.type) {
    case 'generic_type': {
      const [head, ta] = named(n);
      const t: DiType = { name: head ? head.text.replace(/\s+/g, '') : compact(n.text) };
      if (ta?.type === 'type_arguments') t.args = named(ta).map(javaType);
      return t;
    }
    case 'wildcard': {
      const bound = named(n).find((x) => x.type !== 'annotation' && x.type !== 'marker_annotation');
      return bound ? javaType(bound) : { name: '*' };
    }
    case 'annotated_type': {
      const inner = named(n).filter((x) => x.type !== 'annotation' && x.type !== 'marker_annotation').pop();
      return inner ? javaType(inner) : { name: compact(n.text) };
    }
    default:
      return { name: n.text.replace(/\s+/g, '') };
  }
}
