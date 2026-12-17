import { beforeAll, describe, expect, it } from 'vitest';
import { extractFacts } from '@/core/code/extract';
import type { DeclQuality, FileFacts, Lang } from '@/core/code/facts';
import { parserFor } from '@/core/parse/treeSitter';
import { initParsers } from '../helpers/analyze';

beforeAll(initParsers);

function facts(lang: Lang, src: string): FileFacts {
  const tree = parserFor(lang).parse(src)!;
  try {
    expect(tree.rootNode.hasError).toBe(false);
    return extractFacts(lang === 'kotlin' ? 'a/S.kt' : 'a/S.java', lang, src, tree);
  } finally {
    tree.delete();
  }
}

/** The quality facts of the declaration called `name`. */
function q(f: FileFacts, name: string): DeclQuality {
  const i = f.decls.findIndex((d) => d.name === name);
  expect(i, name).toBeGreaterThanOrEqual(0);
  return f.quality![i]!;
}

// Every expected number below was counted by hand from the snippet.
describe('Kotlin class metrics', () => {
  const src = `package p
class K {
  fun a(x: Int, s: String?): Int {
    if (x > 0 && x < 5) return 1
    else if (x == 7) return 2
    when (x) { 1 -> {}; 2, 3 -> {}; else -> {} }
    for (i in 0..x) { if (i > 2) { println(i) } }
    while (x > 1 || x < -1) {}
    do {} while (false)
    try {} catch (e: Exception) {}
    val y = s?.length ?: 0
    return y
  }
}
class Split(private val a: Int, private val b: Int) {
  fun readA() = a
  fun twiceA() = readA() * 2
  fun readB() = b
  fun shadow(): Int { val a = 5; return a }
}
class Outer : Base(), Api {
  val x = 1
  override fun f() = x
  companion object {
    const val K = 1
    fun make() = Outer()
  }
  class Nested {
    fun g() {}
  }
}
interface Api {
  fun f(): Int
}

// top-level
/* block
   comment */
fun helper(x: Int) = x

val top = 1
`;
  let f: FileFacts;
  beforeAll(() => {
    f = facts('kotlin', src);
  });

  it('counts every kind of decision once, and the deepest nesting', () => {
    // 1 + if + && + else-if + when values 1, 2, 3 + for + nested if + while + || + do + catch + ?: (not ?.) = 14
    const k = q(f, 'K');
    expect(k.methods).toEqual([{ name: 'a', line: 3, loc: 11, cc: 14, depth: 2, params: 2 }]);
    expect(k).toMatchObject({ endLine: 14, loc: 13, nom: 1, wmc: 14, maxCc: 14, rfc: 2, lcom4: 1 });
  });

  it('splits methods that share no field and do not call each other (LCOM4)', () => {
    // {readA, twiceA} share `a` by call; {readB}; {shadow} only reads its own local `a`.
    expect(q(f, 'Split')).toMatchObject({ nof: 2, nom: 4, lcom4: 3, rfc: 4, loc: 6 });
  });

  it('folds the companion into the outer class as static members', () => {
    expect(q(f, 'Outer')).toMatchObject({ endLine: 31, loc: 11, nof: 2, nosf: 1, nom: 2, nosm: 1, norm: 1, lcom4: 1 });
    expect(q(f, 'Outer').supers).toEqual([{ name: 'Base', extends: true }, { name: 'Api' }]);
    // Constructor calls are not method calls: RFC is just f and make.
    expect(q(f, 'Outer').rfc).toBe(2);
    expect(q(f, 'Companion')).toMatchObject({ companion: true, nom: 0, nof: 0 });
    expect(q(f, 'Nested')).toMatchObject({ nom: 1, loc: 3, lcom4: 1 });
  });

  it('has no cohesion for interfaces and measures top-level code as the file', () => {
    expect(q(f, 'Api').lcom4).toBeUndefined();
    const file = q(f, 'S.kt');
    // helper and top; comments and blank lines don't count.
    expect(file).toMatchObject({ loc: 2, nom: 1, nof: 1, endLine: 41 });
    expect(file.lcom4).toBeUndefined();
    expect(file.methods[0]).toMatchObject({ name: 'helper', params: 1, cc: 1 });
  });
});

describe('Java class metrics', () => {
  const src = `package p;
/** doc */
public class A extends B implements C {
  private int n; static final int K = 1, L = 2;
  A(int n) { this.n = n; if (n > 0) { n++; } }
  static { if (K > 0) {} }
  @Override public int run(int a, String b) {
    switch (a) { case 1: case 2: return 1; default: return 0; }
  }
  int sw(int a) { return switch (a) { case 1, 2 -> 3; default -> 4; }; }
  int t(int a) { for (int i : xs) {} for (;;) {} do {} while (a > 0 && n < 1 || a == 2); try {} catch (E e) {} return a > 0 ? n : load(); }
  int load() { return this.n + helper.go(); }
  static int util() { return K; }
  class In { void z() {} }
}`;
  let f: FileFacts;
  beforeAll(() => {
    f = facts('java', src);
  });

  it('counts fields, methods, overrides and statics; constructors are not methods', () => {
    expect(q(f, 'A')).toMatchObject({ endLine: 15, loc: 13, nof: 3, nosf: 2, nom: 5, nosm: 1, norm: 1 });
    expect(q(f, 'A').supers).toEqual([
      { name: 'B', extends: true },
      { name: 'C', extends: false },
    ]);
  });

  it('adds constructor and initialiser decisions to WMC', () => {
    const a = q(f, 'A');
    expect(a.methods.map((m) => [m.name, m.cc])).toEqual([
      ['run', 3],
      ['sw', 3],
      ['t', 8],
      ['load', 1],
      ['util', 1],
    ]);
    // 3 + 3 + 8 + 1 + 1, plus the constructor's if and the static block's if.
    expect(a.wmc).toBe(18);
    expect(a.maxCc).toBe(8);
    expect(a.methods.find((m) => m.name === 'run')).toMatchObject({ override: true, params: 2, loc: 3 });
    expect(a.methods.find((m) => m.name === 'util')).toMatchObject({ static: true });
  });

  it('computes RFC and LCOM4 without static methods', () => {
    // RFC: 5 methods + go(). LCOM4: {t, load} share n, {run}, {sw}.
    expect(q(f, 'A')).toMatchObject({ rfc: 6, lcom4: 3 });
    expect(q(f, 'In')).toMatchObject({ nom: 1, loc: 1, lcom4: 1 });
  });
});
