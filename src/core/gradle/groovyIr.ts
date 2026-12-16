import { snippet, str, type Arg, type Expr, type Stmt } from './ir';

/**
 * Focused Groovy reader for build.gradle / settings.gradle / script plugins.
 *
 * The tree-sitter Groovy grammar mis-parsed 90% of real build files (milestone 0 spike), so this is a
 * small hand-written tokenizer + recursive-descent parser for the subset Gradle scripts use:
 * command calls without parentheses (`implementation project(':a')`), command chains
 * (`id 'x' version '1' apply false`), closures, named arguments, list/map literals, assignments,
 * `if`/`else`, `def` declarations and GStrings. Anything it does not understand becomes an `other`
 * statement; it recovers at the next line, so one odd construct never hides the rest of the file.
 */

type TokKind = 'ident' | 'str' | 'num' | 'punct' | 'nl' | 'eof';
interface Tok {
  kind: TokKind;
  v: string;
  /** For strings: true when it contains `$` interpolation. */
  dynamic?: boolean;
  line: number;
  start: number;
  end: number;
  spaceBefore: boolean;
}

const PUNCT = [
  '?.', '*.', '.&', '.@', '?:', '->', '..', '==', '!=', '<=', '>=', '&&', '||', '+=', '-=', '*=', '/=', '<<', '>>', '++', '--', '=~', '**',
  '{', '}', '(', ')', '[', ']', ',', ':', ';', '.', '=', '+', '-', '*', '/', '%', '<', '>', '!', '?', '&', '|', '^', '~', '@',
];

export function tokenize(src: string): Tok[] {
  const toks: Tok[] = [];
  let i = 0;
  let line = 1;
  let space = false;
  const n = src.length;
  const push = (kind: TokKind, v: string, start: number, extra: Partial<Tok> = {}) => {
    toks.push({ kind, v, line: lineAt, start, end: i, spaceBefore: space, ...extra });
    space = false;
  };
  let lineAt = 1;
  while (i < n) {
    const c = src[i]!;
    lineAt = line;
    if (c === '\n') {
      push('nl', '\n', i);
      i++;
      line++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f') {
      i++;
      space = true;
      continue;
    }
    if (c === '\\' && src[i + 1] === '\n') {
      i += 2;
      line++;
      space = true;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      for (let j = i; j < stop; j++) if (src[j] === '\n') line++;
      i = stop;
      space = true;
      continue;
    }
    if (c === '#' && src[i + 1] === '!' && i === 0) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (c === '"' || c === "'") {
      const start = i;
      const triple = src.startsWith(c.repeat(3), i);
      const quote = triple ? c.repeat(3) : c;
      i += quote.length;
      let v = '';
      let dynamic = false;
      while (i < n && !src.startsWith(quote, i)) {
        const ch = src[i]!;
        if (ch === '\\' && i + 1 < n) {
          const nx = src[i + 1]!;
          v += nx === 'n' ? '\n' : nx === 't' ? '\t' : nx === '\n' ? '' : nx;
          if (nx === '\n') line++;
          i += 2;
          continue;
        }
        if (ch === '\n') {
          if (!triple) break; // unterminated single-line string: stop at end of line
          line++;
        }
        if (ch === '$' && c === '"' && /[\w{]/.test(src[i + 1] ?? '')) dynamic = true;
        v += ch;
        i++;
      }
      if (src.startsWith(quote, i)) i += quote.length;
      push('str', v, start, { dynamic });
      continue;
    }
    if (/[0-9]/.test(c)) {
      const start = i;
      while (i < n && /[0-9a-zA-Z_.]/.test(src[i]!)) {
        if (src[i] === '.' && !/[0-9]/.test(src[i + 1] ?? '')) break;
        i++;
      }
      push('num', src.slice(start, i), start);
      continue;
    }
    if (/[\p{L}_$]/u.test(c)) {
      const start = i;
      while (i < n && /[\p{L}\p{N}_$]/u.test(src[i]!)) i++;
      push('ident', src.slice(start, i), start);
      continue;
    }
    const start = i;
    const p = PUNCT.find((x) => src.startsWith(x, i)) ?? c;
    i += p.length;
    push('punct', p, start);
  }
  lineAt = line;
  push('eof', '', i);
  return toks;
}

class ParseError extends Error {}

const ARG_START_KEYWORDS = new Set(['instanceof', 'in', 'as']);
const BINARY_OPS = new Set(['?:', '==', '!=', '<=', '>=', '&&', '||', '+', '-', '*', '/', '%', '<', '>', '<<', '>>', '=~', '**', '..', '?', '&', '|', '^', 'instanceof', 'in', 'as']);

class Parser {
  private p = 0;
  /** >0 while inside ( or [ where newlines do not end anything. */
  private nest = 0;

  constructor(private readonly toks: Tok[], private readonly src: string) {}

  private raw(): Tok {
    return this.toks[this.p]!;
  }
  private peek(): Tok {
    if (this.nest > 0) while (this.raw().kind === 'nl') this.p++;
    return this.raw();
  }
  private next(): Tok {
    const t = this.peek();
    if (t.kind !== 'eof') this.p++;
    return t;
  }
  private is(v: string): boolean {
    const t = this.peek();
    return t.kind === 'punct' && t.v === v;
  }
  private isIdent(v?: string): boolean {
    const t = this.peek();
    return t.kind === 'ident' && (v === undefined || t.v === v);
  }
  private expect(v: string): Tok {
    const t = this.next();
    if (t.v !== v) throw new ParseError(`expected ${v} at line ${t.line}, found ${t.v || t.kind}`);
    return t;
  }
  private skipNl() {
    while (this.raw().kind === 'nl' || (this.raw().kind === 'punct' && this.raw().v === ';')) this.p++;
  }
  private nested<T>(f: () => T): T {
    this.nest++;
    try {
      return f();
    } finally {
      this.nest--;
    }
  }
  private flat<T>(f: () => T): T {
    const saved = this.nest;
    this.nest = 0;
    try {
      return f();
    } finally {
      this.nest = saved;
    }
  }

  parseFile(): Stmt[] {
    return this.statements(true);
  }

  /** Statements until `}` (not consumed) or end of file. */
  private statements(top: boolean): Stmt[] {
    const out: Stmt[] = [];
    for (;;) {
      this.skipNl();
      const t = this.raw();
      if (t.kind === 'eof') break;
      if (t.kind === 'punct' && t.v === '}') {
        if (top) {
          this.p++; // stray brace at top level
          continue;
        }
        break;
      }
      const startTok = this.p;
      const progress = () => {
        // Never loop on the same token: skip it if nothing was consumed.
        if (this.p === startTok && this.raw().kind !== 'eof' && !(this.raw().kind === 'punct' && this.raw().v === '}')) this.p++;
      };
      try {
        const s = this.statement();
        if (s) out.push(s);
      } catch (e) {
        if (!(e instanceof ParseError)) throw e;
        this.p = startTok;
        out.push(this.recover());
      }
      // A statement must end at a newline, `;`, `}` or eof; otherwise resync.
      const after = this.raw();
      if (!(after.kind === 'nl' || after.kind === 'eof' || (after.kind === 'punct' && (after.v === ';' || after.v === '}')))) {
        this.recover();
      }
      progress();
    }
    return out;
  }

  /** Skips to the end of the current logical line, keeping braces balanced. */
  private recover(): Stmt {
    const first = this.raw();
    // Only braces decide where the broken statement ends: an unbalanced ( or [ must not swallow later lines.
    let braces = 0;
    let last = first;
    for (;;) {
      const t = this.raw();
      if (t.kind === 'eof') break;
      if (t.kind === 'punct' && t.v === '{') braces++;
      if (t.kind === 'punct' && t.v === '}') {
        if (braces === 0) break;
        braces--;
      }
      if (braces === 0 && (t.kind === 'nl' || (t.kind === 'punct' && t.v === ';'))) break;
      last = t;
      this.p++;
    }
    return { k: 'other', line: first.line, text: snippet(this.src.slice(first.start, Math.max(first.end, last.end))) };
  }

  private loc(startTok: Tok): { line: number; text: string } {
    const end = this.toks[Math.max(0, this.p - 1)]!.end;
    return { line: startTok.line, text: snippet(this.src.slice(startTok.start, Math.max(end, startTok.end))) };
  }

  private statement(): Stmt | undefined {
    const t = this.peek();
    if (t.kind === 'punct' && t.v === '@') {
      this.annotation();
      return undefined;
    }
    if (t.kind === 'ident') {
      switch (t.v) {
        case 'import':
        case 'package': {
          const s = this.recover();
          if (t.v === 'package') return { ...s, k: 'package', name: s.text.replace(/^package\s+/, '').replace(/;$/, '') };
          return s;
        }
        case 'if':
          return this.ifStatement();
        case 'for':
        case 'while': {
          this.next();
          this.expect('(');
          const cond = this.nested(() => this.skipBalanced(')'));
          const body = this.blockOrStatement();
          return { ...this.loc(t), k: 'if', cond: `${t.v} (${cond})`, then: body };
        }
        case 'try': {
          this.next();
          const body = this.block();
          this.skipNl();
          while (this.isIdent('catch') || this.isIdent('finally')) {
            const kw = this.next();
            if (kw.v === 'catch') {
              this.expect('(');
              this.nested(() => this.skipBalanced(')'));
            }
            this.block();
            this.skipNlPeekElse();
          }
          return { ...this.loc(t), k: 'if', cond: 'try', then: body };
        }
        case 'return':
        case 'throw': {
          this.next();
          if (this.atStatementEnd()) return { ...this.loc(t), k: 'other' };
          const e = this.expression();
          return { ...this.loc(t), k: 'expr', e };
        }
        case 'class':
        case 'interface':
        case 'enum':
          return this.classDecl();
        case 'def':
        case 'final':
        case 'static':
        case 'private':
        case 'public':
        case 'protected':
          return this.declaration();
      }
      // `Type name = …` or `Type name(…) {` typed declarations: ident ident followed by = or (
      const t2 = this.toks[this.p + 1];
      const t3 = this.toks[this.p + 2];
      if (t2?.kind === 'ident' && t3?.kind === 'punct' && /^[A-Z]/.test(t.v)) {
        if (t3.v === '=' || (t3.v === '(' && this.looksLikeMethodDecl())) return this.declaration();
      }
    }
    return this.expressionStatement();
  }

  private skipNlPeekElse() {
    const save = this.p;
    this.skipNl();
    if (!(this.isIdent('catch') || this.isIdent('finally') || this.isIdent('else'))) this.p = save;
  }

  private looksLikeMethodDecl(): boolean {
    // Type name(params) { … }
    let j = this.p + 3;
    let depth = 1;
    while (j < this.toks.length && depth > 0) {
      const t = this.toks[j]!;
      if (t.kind === 'punct' && t.v === '(') depth++;
      if (t.kind === 'punct' && t.v === ')') depth--;
      if (t.kind === 'eof') return false;
      j++;
    }
    while (this.toks[j]?.kind === 'nl') j++;
    return this.toks[j]?.kind === 'punct' && this.toks[j]!.v === '{';
  }

  private annotation() {
    this.expect('@');
    this.next();
    while (this.is('.')) {
      this.next();
      this.next();
    }
    if (this.is('(')) {
      this.next();
      this.nested(() => this.skipBalanced(')'));
    }
  }

  private atStatementEnd(): boolean {
    const t = this.raw();
    return t.kind === 'nl' || t.kind === 'eof' || (t.kind === 'punct' && (t.v === ';' || t.v === '}'));
  }

  private ifStatement(): Stmt {
    const start = this.next();
    this.expect('(');
    const cond = this.nested(() => this.skipBalanced(')'));
    const then = this.blockOrStatement();
    const save = this.p;
    this.skipNl();
    if (this.isIdent('else')) {
      this.next();
      const elseBody = this.isIdent('if') ? [this.ifStatement()] : this.blockOrStatement();
      return { ...this.loc(start), k: 'if', cond, then, else: elseBody };
    }
    this.p = save;
    return { ...this.loc(start), k: 'if', cond, then };
  }

  private blockOrStatement(): Stmt[] {
    this.skipNlOnly();
    if (this.is('{')) return this.block();
    const s = this.statement();
    return s ? [s] : [];
  }

  private skipNlOnly() {
    while (this.raw().kind === 'nl') this.p++;
  }

  private block(): Stmt[] {
    this.skipNlOnly();
    this.expect('{');
    const body = this.flat(() => this.statements(false));
    this.expect('}');
    return body;
  }

  /** Consumes tokens up to and including the matching closer (the opener is already consumed); returns the text between. */
  private skipBalanced(closer: string): string {
    const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
    const stack = [closer];
    const p0 = this.p;
    for (;;) {
      const t = this.raw();
      if (t.kind === 'eof') throw new ParseError('unbalanced');
      this.p++;
      if (t.kind === 'punct' && t.v === stack.at(-1)) {
        stack.pop();
        if (!stack.length) break;
      } else if (t.kind === 'punct' && pairs[t.v]) stack.push(pairs[t.v]!);
    }
    if (this.p - 1 === p0) return '';
    return this.src.slice(this.toks[p0]!.start, this.toks[this.p - 2]!.end).replace(/\s+/g, ' ').trim();
  }

  private classDecl(): Stmt {
    const start = this.next();
    const name = this.next().v;
    const supertypes: string[] = [];
    while (!this.is('{') && this.raw().kind !== 'eof') {
      const t = this.next();
      if (t.kind === 'ident' && t.v !== 'extends' && t.v !== 'implements') supertypes.push(t.v);
    }
    const body = this.block();
    return { ...this.loc(start), k: 'class', name, object: false, supertypes, body };
  }

  private declaration(): Stmt {
    const start = this.peek();
    while (this.isIdent() && ['def', 'final', 'static', 'private', 'public', 'protected'].includes(this.peek().v)) this.next();
    // Optional type, then name.
    let name = this.next().v;
    if (this.isIdent()) {
      // `String name` or generic-less typed declaration.
      name = this.next().v;
    } else if (this.is('<')) {
      this.next();
      this.nested(() => this.skipBalanced('>'));
      name = this.next().v;
    }
    if (this.is('(')) {
      // Method declaration: def name(params) { body }
      this.next();
      const params = this.nested(() => this.skipBalanced(')'))
        .split(',')
        .map((p) => p.trim().split(/\s+/).at(-1) ?? '')
        .filter(Boolean);
      const body = this.block();
      return { ...this.loc(start), k: 'fun', name, params, body };
    }
    if (this.is('=')) {
      this.next();
      const value = this.expression();
      return { ...this.loc(start), k: 'val', name, value };
    }
    return { ...this.loc(start), k: 'val', name };
  }

  private expressionStatement(): Stmt {
    const start = this.peek();
    const e = this.expression(true);
    const t = this.peek();
    if (t.kind === 'punct' && ['=', '+=', '-=', '*=', '/=', '<<'].includes(t.v)) {
      this.next();
      const value = this.expression();
      return { ...this.loc(start), k: 'assign', target: e, op: t.v, value };
    }
    return { ...this.loc(start), k: 'expr', e };
  }

  /** Can this token begin an argument of a parenthesis-less command call? */
  private startsCommandArg(t: Tok): boolean {
    if (!t.spaceBefore) return false;
    if (t.kind === 'str' || t.kind === 'num') return true;
    if (t.kind === 'ident') return !ARG_START_KEYWORDS.has(t.v);
    if (t.kind === 'punct') return t.v === '[';
    return false;
  }

  /**
   * Parses an expression. In statement position (`command` = true) a name followed by an argument
   * on the same line is a command call: `implementation libs.x`, `id 'a' version '1'`.
   */
  private expression(command = false): Expr {
    let e = this.ternary();
    if (command && this.nest === 0) {
      while ((e.k === 'name' || e.k === 'member' || (e.k === 'call' && this.isChainable(e))) && this.startsCommandArg(this.raw())) {
        if (e.k === 'call') {
          // Command chain: `id 'x' version '1'` → id('x').version('1').
          const nameTok = this.raw();
          if (nameTok.kind !== 'ident') break;
          this.p++;
          const callArgs = this.commandArgs();
          e = { k: 'call', fn: { k: 'member', obj: e, name: nameTok.v }, args: callArgs };
          if (this.raw().kind === 'punct' && this.raw().v === '{') e = { ...e, lambda: this.closureBody() };
          continue;
        }
        const callArgs = this.commandArgs();
        e = { k: 'call', fn: e, args: callArgs };
        if (this.raw().kind === 'punct' && this.raw().v === '{') e = { ...e, lambda: this.closureBody() };
      }
    }
    return e;
  }

  private isChainable(e: Extract<Expr, { k: 'call' }>): boolean {
    // Only chain after a command call whose next token is an identifier followed by an argument.
    const t = this.raw();
    const t2 = this.toks[this.p + 1];
    return !!e && t.kind === 'ident' && !!t2 && this.startsCommandArg(t2);
  }

  /** Arguments of a command call: comma-separated, ends at newline unless the line ends with a comma. */
  private commandArgs(): Arg[] {
    const out: Arg[] = [];
    for (;;) {
      out.push(this.argument());
      if (this.raw().kind === 'punct' && this.raw().v === ',') {
        this.p++;
        this.skipNlOnly();
        continue;
      }
      break;
    }
    return out;
  }

  private argument(): Arg {
    const t = this.peek();
    const t2 = this.toks[this.p + 1];
    if ((t.kind === 'ident' || t.kind === 'str') && t2?.kind === 'punct' && t2.v === ':') {
      this.next();
      this.next();
      return { name: t.v, value: this.ternary() };
    }
    return { value: this.ternary() };
  }

  private ternary(): Expr {
    let left = this.unary();
    for (;;) {
      const t = this.peek();
      const op = t.kind === 'punct' || t.kind === 'ident' ? t.v : '';
      if (!BINARY_OPS.has(op)) break;
      if (t.kind === 'ident' && !['instanceof', 'in', 'as'].includes(op)) break;
      this.next();
      if (op === '?') {
        const a = this.ternary();
        this.expect(':');
        const b = this.ternary();
        left = { k: 'binary', op: '?:', left: a, right: b };
        continue;
      }
      if (op === 'as' || op === 'instanceof') {
        this.next(); // type name
        continue;
      }
      this.skipNlOnly();
      const right = this.unary();
      left = { k: 'binary', op, left, right };
    }
    return left;
  }

  private unary(): Expr {
    const t = this.peek();
    if (t.kind === 'punct' && (t.v === '!' || t.v === '-' || t.v === '+' || t.v === '~' || t.v === '++' || t.v === '--')) {
      this.next();
      const inner = this.unary();
      return t.v === '-' && inner.k === 'num' ? { k: 'num', v: `-${inner.v}` } : { k: 'other', text: t.v + (inner.k === 'other' ? inner.text : '…') };
    }
    return this.postfix(this.primary());
  }

  private postfix(e: Expr): Expr {
    for (;;) {
      const t = this.raw();
      if (t.kind === 'punct' && (t.v === '.' || t.v === '?.' || t.v === '*.' || t.v === '.&' || t.v === '.@')) {
        this.p++;
        this.skipNlOnly();
        const name = this.next();
        e = { k: 'member', obj: e, name: name.kind === 'str' ? name.v : name.v };
        continue;
      }
      // Leading-dot continuation on the next line: `foo\n  .bar()`
      if (t.kind === 'nl') {
        let j = this.p;
        while (this.toks[j]?.kind === 'nl') j++;
        const nt = this.toks[j];
        if (nt?.kind === 'punct' && (nt.v === '.' || nt.v === '?.')) {
          this.p = j;
          continue;
        }
        break;
      }
      if (t.kind === 'punct' && t.v === '(' ) {
        this.p++;
        const callArgs = this.nested(() => this.parenArgs());
        e = { k: 'call', fn: e, args: callArgs };
        if (this.raw().kind === 'punct' && this.raw().v === '{') e = { ...e, lambda: this.closureBody() };
        continue;
      }
      if (t.kind === 'punct' && t.v === '{' && (e.k === 'name' || e.k === 'member')) {
        // `android { … }` → android({ … })
        e = { k: 'call', fn: e, args: [], lambda: this.closureBody() };
        continue;
      }
      if (t.kind === 'punct' && t.v === '[' && !t.spaceBefore) {
        this.p++;
        const index = this.nested(() => this.ternary());
        this.nested(() => this.expect(']'));
        e = { k: 'index', obj: e, index };
        continue;
      }
      if (t.kind === 'punct' && (t.v === '++' || t.v === '--')) {
        this.p++;
        continue;
      }
      break;
    }
    return e;
  }

  private parenArgs(): Arg[] {
    const out: Arg[] = [];
    if (this.is(')')) {
      this.next();
      return out;
    }
    for (;;) {
      out.push(this.argument());
      if (this.is(',')) {
        this.next();
        if (this.is(')')) {
          this.next();
          break;
        }
        continue;
      }
      this.expect(')');
      break;
    }
    return out;
  }

  private closureBody(): Stmt[] {
    this.expect('{');
    // Skip closure parameters `{ a, b ->`.
    let j = this.p;
    let depth = 0;
    let arrow = -1;
    while (j < this.toks.length) {
      const t = this.toks[j]!;
      if (t.kind === 'eof') break;
      if (t.kind === 'punct' && (t.v === '(' || t.v === '[' || t.v === '{')) depth++;
      if (t.kind === 'punct' && (t.v === ')' || t.v === ']' || t.v === '}')) {
        if (depth === 0) break;
        depth--;
      }
      if (depth === 0 && t.kind === 'nl') break;
      if (depth === 0 && t.kind === 'punct' && t.v === '->') {
        arrow = j;
        break;
      }
      j++;
    }
    if (arrow !== -1) this.p = arrow + 1;
    const body = this.flat(() => this.statements(false));
    this.flat(() => this.expect('}'));
    return body;
  }

  private primary(): Expr {
    const t = this.next();
    switch (t.kind) {
      case 'str':
        return str(t.v, !!t.dynamic);
      case 'num':
        return { k: 'num', v: t.v };
      case 'ident':
        if (t.v === 'true' || t.v === 'false') return { k: 'bool', v: t.v === 'true' };
        if (t.v === 'null') return { k: 'null' };
        if (t.v === 'new') {
          let name = this.next().v;
          while (this.is('.')) {
            this.next();
            name += `.${this.next().v}`;
          }
          if (this.is('<')) {
            this.next();
            this.nested(() => this.skipBalanced('>'));
          }
          if (this.is('(')) {
            this.next();
            const callArgs = this.nested(() => this.parenArgs());
            return { k: 'call', fn: { k: 'name', v: `new ${name}` }, args: callArgs };
          }
          return { k: 'other', text: `new ${name}` };
        }
        return { k: 'name', v: t.v };
      case 'punct':
        if (t.v === '(') {
          const inner = this.nested(() => this.ternary());
          this.nested(() => this.expect(')'));
          return inner;
        }
        if (t.v === '[') return this.nested(() => this.listOrMap());
        if (t.v === '{') {
          this.p--;
          return { k: 'lambda', body: this.closureBody() };
        }
        if (t.v === '@') {
          this.p--;
          this.annotation();
          return this.primary();
        }
        throw new ParseError(`unexpected ${t.v} at line ${t.line}`);
      default:
        throw new ParseError(`unexpected ${t.kind} at line ${t.line}`);
    }
  }

  private listOrMap(): Expr {
    if (this.is(':')) {
      this.next();
      this.expect(']');
      return { k: 'map', entries: [] };
    }
    if (this.is(']')) {
      this.next();
      return { k: 'list', items: [] };
    }
    const items: Expr[] = [];
    const entries: { key: string; value: Expr }[] = [];
    for (;;) {
      const t = this.peek();
      const t2 = this.toks[this.p + 1];
      if ((t.kind === 'ident' || t.kind === 'str' || t.kind === 'num') && t2?.kind === 'punct' && t2.v === ':') {
        this.next();
        this.next();
        entries.push({ key: t.v, value: this.ternary() });
      } else {
        items.push(this.ternary());
      }
      if (this.is(',')) {
        this.next();
        if (this.is(']')) {
          this.next();
          break;
        }
        continue;
      }
      this.expect(']');
      break;
    }
    return entries.length ? { k: 'map', entries } : { k: 'list', items };
  }
}

export function groovyToIr(src: string): Stmt[] {
  return new Parser(tokenize(src), src).parseFile();
}
