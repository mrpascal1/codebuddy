import type { Node } from 'web-tree-sitter';
import { snippet, str, type Arg, type Expr, type Stmt } from './ir';

/**
 * Converts a tree-sitter-kotlin syntax tree (grammar @tree-sitter-grammars/tree-sitter-kotlin 1.1.0)
 * into the shared build-logic IR. Works for .gradle.kts scripts and for convention plugin .kt sources.
 */
export function kotlinToIr(root: Node): Stmt[] {
  return statements(root.namedChildren);
}

function statements(nodes: (Node | null)[]): Stmt[] {
  const out: Stmt[] = [];
  for (const n of nodes) {
    if (!n || n.type === 'comment' || n.type === 'line_comment' || n.type === 'block_comment') continue;
    out.push(stmt(n));
  }
  return out;
}

const loc = (n: Node) => ({ line: n.startPosition.row + 1, text: snippet(n.text) });

function stmt(n: Node): Stmt {
  switch (n.type) {
    case 'package_header':
      return { ...loc(n), k: 'package', name: n.namedChildren.find((c) => c?.type === 'qualified_identifier')?.text ?? '' };
    case 'import':
    case 'import_list':
    case 'file_annotation':
    case 'shebang_line':
      return { ...loc(n), k: 'other' };
    case 'assignment': {
      const left = n.childForFieldName('left');
      const right = n.childForFieldName('right');
      const op = n.childForFieldName('operator')?.text ?? '=';
      if (!left || !right) return { ...loc(n), k: 'other' };
      return { ...loc(n), k: 'assign', target: expr(left), op, value: expr(right) };
    }
    case 'property_declaration': {
      const decl = n.namedChildren.find((c) => c?.type === 'variable_declaration');
      const name = decl?.namedChildren.find((c) => c?.type === 'identifier')?.text ?? '';
      const delegateNode = n.namedChildren.find((c) => c?.type === 'property_delegate');
      let value: Expr | undefined;
      let delegate: Expr | undefined;
      if (delegateNode) {
        const inner = delegateNode.namedChildren.at(-1);
        if (inner) delegate = expr(inner);
      } else {
        // The initializer is the named child after `=`.
        let seenEq = false;
        for (const c of n.children) {
          if (!c) continue;
          if (c.type === '=') seenEq = true;
          else if (seenEq && c.isNamed) {
            value = expr(c);
            break;
          }
        }
      }
      return { ...loc(n), k: 'val', name: unquote(name), value, delegate };
    }
    case 'if_expression':
      return ifStmt(n);
    case 'function_declaration': {
      const name = n.childForFieldName('name')?.text ?? '';
      let receiver: string | undefined;
      for (const c of n.children) {
        if (!c) continue;
        if (c.type === 'fun') continue;
        if (c.type === 'user_type' || c.type === 'nullable_type') {
          receiver = c.text;
        }
        if (c.type === 'identifier' || c === n.childForFieldName('name')) break;
      }
      const paramsNode = n.namedChildren.find((c) => c?.type === 'function_value_parameters');
      const params = (paramsNode?.namedChildren ?? [])
        .filter((p): p is Node => p?.type === 'parameter')
        .map((p) => p.namedChildren.find((c) => c?.type === 'identifier')?.text ?? '');
      const bodyNode = n.namedChildren.find((c) => c?.type === 'function_body');
      let body: Stmt[] = [];
      if (bodyNode) {
        const block = bodyNode.namedChildren.find((c) => c?.type === 'block');
        if (block) body = statements(block.namedChildren);
        else {
          const e = bodyNode.namedChildren.find((c) => c?.isNamed);
          if (e) body = [stmt(e)];
        }
      }
      return { ...loc(n), k: 'fun', name, receiver, params, body };
    }
    case 'class_declaration':
    case 'object_declaration':
    case 'companion_object': {
      const name = n.childForFieldName('name')?.text ?? (n.type === 'companion_object' ? 'Companion' : '');
      const supers = n.namedChildren.find((c) => c?.type === 'delegation_specifiers');
      const supertypes = (supers?.namedChildren ?? []).filter((c): c is Node => !!c).map((c) => c.text);
      const body = n.namedChildren.find((c) => c?.type === 'class_body' || c?.type === 'enum_class_body');
      return {
        ...loc(n),
        k: 'class',
        name,
        object: n.type !== 'class_declaration',
        supertypes,
        body: body ? statements(body.namedChildren) : [],
      };
    }
    case 'infix_expression': {
      // `companion object { … }` comes out of this grammar as an infix expression.
      const kids = n.namedChildren;
      if (kids[0]?.text === 'companion' && kids[1]?.text === 'object' && kids[2]?.type === 'lambda_literal') {
        return { ...loc(n), k: 'class', name: 'Companion', object: true, supertypes: [], body: lambdaBody(kids[2]) };
      }
      return { ...loc(n), k: 'expr', e: expr(n) };
    }
    case 'type_alias':
    case 'getter':
    case 'setter':
    case 'secondary_constructor':
    case 'anonymous_initializer':
      return { ...loc(n), k: 'other' };
    default:
      return { ...loc(n), k: 'expr', e: expr(n) };
  }
}

function ifStmt(n: Node): Stmt {
  const cond = n.childForFieldName('condition');
  const branches: Node[] = [];
  let elseIdx = -1;
  for (const c of n.children) {
    if (!c) continue;
    if (c.type === 'else') elseIdx = branches.length;
    else if (c.isNamed && c !== cond) branches.push(c);
  }
  const body = (b: Node | undefined): Stmt[] => {
    if (!b) return [];
    if (b.type === 'block' || b.type === 'control_structure_body') return statements(b.namedChildren);
    return [stmt(b)];
  };
  const thenB = elseIdx === 0 ? undefined : branches[0];
  const elseB = elseIdx >= 0 ? branches[elseIdx] : undefined;
  return { ...loc(n), k: 'if', cond: cond ? snippet(cond.text, 120) : '', then: body(thenB), else: elseB ? body(elseB) : undefined };
}

function lambdaBody(n: Node): Stmt[] {
  return statements(n.namedChildren.filter((c) => c?.type !== 'lambda_parameters'));
}

function unquote(name: string): string {
  return name.startsWith('`') && name.endsWith('`') ? name.slice(1, -1) : name;
}

function stringValue(n: Node): Expr {
  let v = '';
  let dynamic = false;
  for (const c of n.children) {
    if (!c) continue;
    if (c.type === 'string_content') v += c.text;
    else if (c.type === 'interpolation' || c.type === 'escape_sequence' || c.type === 'character_escape_seq') {
      if (c.type === 'interpolation') dynamic = true;
      v += c.type === 'interpolation' ? c.text : unescape(c.text);
    }
  }
  if (/\$[\w{]/.test(v)) dynamic = true;
  return str(v, dynamic);
}

function unescape(s: string): string {
  const map: Record<string, string> = { '\\n': '\n', '\\t': '\t', '\\"': '"', "\\'": "'", '\\\\': '\\', '\\$': '$' };
  return map[s] ?? s;
}

function args(n: Node | undefined): Arg[] {
  if (!n) return [];
  const out: Arg[] = [];
  for (const a of n.namedChildren) {
    if (!a || a.type !== 'value_argument') continue;
    const kids = a.children.filter((c): c is Node => !!c);
    const eq = kids.findIndex((c) => c.type === '=');
    if (eq > 0) {
      const value = kids.slice(eq + 1).find((c) => c.isNamed);
      out.push({ name: unquote(kids[eq - 1]!.text), value: value ? expr(value) : { k: 'other', text: '' } });
    } else {
      const value = kids.find((c) => c.isNamed);
      if (value) out.push({ value: expr(value) });
    }
  }
  return out;
}

export function expr(n: Node): Expr {
  switch (n.type) {
    case 'identifier':
    case 'simple_identifier':
    case 'type_identifier': {
      const t = unquote(n.text);
      if (t === 'true' || t === 'false') return { k: 'bool', v: t === 'true' };
      if (t === 'null') return { k: 'null' };
      return { k: 'name', v: t };
    }
    case 'this_expression':
      return { k: 'name', v: 'this' };
    case 'string_literal':
    case 'multiline_string_literal':
    case 'line_string_literal':
      return stringValue(n);
    case 'number_literal':
    case 'integer_literal':
    case 'long_literal':
    case 'real_literal':
    case 'hex_literal':
      return { k: 'num', v: n.text };
    case 'boolean_literal':
      return { k: 'bool', v: n.text === 'true' };
    case 'null_literal':
      return { k: 'null' };
    case 'parenthesized_expression': {
      const inner = n.namedChildren.find((c) => c?.isNamed);
      return inner ? expr(inner) : { k: 'other', text: n.text };
    }
    case 'navigation_expression': {
      const kids = n.namedChildren.filter((c): c is Node => !!c);
      const obj = kids[0];
      const last = kids.at(-1);
      if (!obj || !last || obj === last) return { k: 'other', text: n.text };
      if (last.type === 'identifier' || last.type === 'simple_identifier') return { k: 'member', obj: expr(obj), name: unquote(last.text) };
      return { k: 'other', text: n.text };
    }
    case 'call_expression':
      return callExpr(n);
    case 'index_expression': {
      const kids = n.namedChildren.filter((c): c is Node => !!c);
      if (kids.length >= 2) return { k: 'index', obj: expr(kids[0]!), index: expr(kids[1]!) };
      return { k: 'other', text: n.text };
    }
    case 'lambda_literal':
    case 'annotated_lambda': {
      const lit = n.type === 'lambda_literal' ? n : n.namedChildren.find((c) => c?.type === 'lambda_literal');
      return { k: 'lambda', body: lit ? lambdaBody(lit) : [] };
    }
    case 'infix_expression': {
      const kids = n.namedChildren.filter((c): c is Node => !!c);
      if (kids.length === 3 && kids[1]!.type === 'identifier') {
        // `id("x") version "1"` → id("x").version("1"), matching how Groovy command chains look.
        return { k: 'call', fn: { k: 'member', obj: expr(kids[0]!), name: kids[1]!.text }, args: [{ value: expr(kids[2]!) }] };
      }
      return { k: 'other', text: n.text };
    }
    case 'binary_expression': {
      const op = n.childForFieldName('operator')?.text ?? '';
      const left = n.childForFieldName('left');
      const right = n.childForFieldName('right');
      if (!left || !right) return { k: 'other', text: n.text };
      // tree-sitter-kotlin reads `configure<T> { … }` as `(configure < T) > { … }`; undo that.
      if (op === '>' && left.type === 'binary_expression' && left.childForFieldName('operator')?.text === '<' && right.type === 'lambda_literal') {
        const fn = left.childForFieldName('left');
        const typeArg = left.childForFieldName('right');
        if (fn && typeArg) return { k: 'call', fn: expr(fn), typeArgs: `<${typeArg.text}>`, args: [], lambda: lambdaBody(right) };
      }
      return { k: 'binary', op, left: expr(left), right: expr(right) };
    }
    case 'elvis_expression':
      return binaryFromChildren(n, '?:');
    case 'additive_expression':
      return binaryFromChildren(n, '+');
    case 'collection_literal':
      return { k: 'list', items: n.namedChildren.filter((c): c is Node => !!c).map(expr) };
    case 'callable_reference':
      return { k: 'other', text: n.text };
    case 'as_expression': {
      const first = n.namedChildren[0];
      return first ? expr(first) : { k: 'other', text: n.text };
    }
    default:
      return { k: 'other', text: n.text };
  }
}

function binaryFromChildren(n: Node, op: string): Expr {
  const kids = n.namedChildren.filter((c): c is Node => !!c);
  if (kids.length === 2) return { k: 'binary', op, left: expr(kids[0]!), right: expr(kids[1]!) };
  return { k: 'other', text: n.text };
}

function callExpr(n: Node): Expr {
  const kids = n.namedChildren.filter((c): c is Node => !!c);
  const callee = kids[0];
  if (!callee) return { k: 'other', text: n.text };
  const typeArgs = kids.find((c) => c.type === 'type_arguments')?.text;
  const argNode = kids.find((c) => c.type === 'value_arguments');
  const lambdaNode = kids.find((c) => c.type === 'annotated_lambda' || c.type === 'lambda_literal');
  const lambda = lambdaNode ? (expr(lambdaNode) as Extract<Expr, { k: 'lambda' }>).body : undefined;
  // `create("x") { … }` parses as call(call(create, args), lambda): merge into one call.
  if (callee.type === 'call_expression' && !argNode && lambda) {
    const inner = callExpr(callee);
    if (inner.k === 'call' && !inner.lambda) return { ...inner, lambda };
  }
  return { k: 'call', fn: expr(callee), args: args(argNode), lambda, typeArgs };
}
