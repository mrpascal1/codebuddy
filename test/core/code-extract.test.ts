import { beforeAll, describe, expect, it } from 'vitest';
import { extractFacts } from '@/core/code/extract';
import type { FileFacts, Lang } from '@/core/code/facts';
import { parserFor } from '@/core/parse/treeSitter';
import { initParsers } from '../helpers/analyze';

beforeAll(initParsers);

function facts(lang: Lang, src: string, path = lang === 'kotlin' ? 'a/Sample.kt' : 'a/Sample.java'): FileFacts {
  const tree = parserFor(lang).parse(src)!;
  try {
    return extractFacts(path, lang, src, tree);
  } finally {
    tree.delete();
  }
}

/** `owner → kind:name` strings, sorted, for compact assertions. */
function refs(f: FileFacts): string[] {
  return f.refs.map((r) => `${f.decls[r.owner]!.name} ${r.kind}:${r.name}`).sort();
}

describe('Kotlin extractor', () => {
  const src = `
package com.ex.feature

import com.ex.core.Repo
import com.ex.core.util.*
import com.ex.ui.Button as Btn
import com.ex.ext.doThing

@HiltViewModel
class FooVm @Inject constructor(private val repo: Repo<Item>, val x: Map<String, List<Bar.Baz>>) : ViewModel(), Clickable {
  companion object {
    const val MAX = 1
  }
  inner class Inner : Base<T>
  fun <T> load(id: Id): Flow<T> {
    val y = Factory.create(id) as Widget
    doThing()
    repo.extension()
    if (y is Other) Btn()
    when (y) { Mode.Fast -> R.string.title }
    return Thing::class.java
  }
}
object Single
fun interface Api {
  fun run()
}
enum class Color(val c: Int) { RED(1), Green(2) }
annotation class Qual
typealias Cb = (Event) -> Unit
@Composable fun Screen(vm: FooVm = hiltViewModel()) { Content(); com.ex.other.Q.run() }
val topProp: Int = 1
`;
  let f: FileFacts;
  beforeAll(() => {
    f = facts('kotlin', src, 'feature/src/main/kotlin/com/ex/feature/FooScreen.kt');
  });

  it('reads package, imports and aliases', () => {
    expect(f.package).toBe('com.ex.feature');
    expect(f.imports).toEqual([
      { name: 'com.ex.core.Repo', alias: undefined, wildcard: false, line: 4 },
      { name: 'com.ex.core.util', alias: undefined, wildcard: true, line: 5 },
      { name: 'com.ex.ui.Button', alias: 'Btn', wildcard: false, line: 6 },
      { name: 'com.ex.ext.doThing', alias: undefined, wildcard: false, line: 7 },
    ]);
  });

  it('declares classes with kinds, nesting and a file facade for top-level members', () => {
    expect(f.decls.map((d) => `${d.kind} ${d.fqn} @${d.line} outer=${d.outer}`)).toEqual([
      'class com.ex.feature.FooVm @10 outer=-1',
      'object com.ex.feature.FooVm.Companion @11 outer=0',
      'class com.ex.feature.FooVm.Inner @14 outer=0',
      'object com.ex.feature.Single @24 outer=-1',
      'interface com.ex.feature.Api @25 outer=-1',
      'enum com.ex.feature.Color @28 outer=-1',
      'annotation com.ex.feature.Qual @29 outer=-1',
      'typealias com.ex.feature.Cb @30 outer=-1',
      'file com.ex.feature.FooScreenKt @31 outer=-1',
    ]);
    expect(f.decls[0]!.annotations).toEqual(['HiltViewModel']);
    expect(f.topLevel).toEqual(['Screen', 'topProp']);
  });

  it('collects every written type name, folding nested classes into the outer one', () => {
    expect(refs(f)).toEqual([
      'Cb type:Event',
      'Cb type:Unit',
      'Color type:Int',
      'FooScreen.kt annotation:Composable',
      'FooScreen.kt call:hiltViewModel',
      'FooScreen.kt expr:Content',
      'FooScreen.kt expr:com.ex.other.Q',
      'FooScreen.kt type:FooVm',
      'FooScreen.kt type:Int',
      'FooVm annotation:HiltViewModel',
      'FooVm annotation:Inject',
      'FooVm call:doThing',
      'FooVm call:extension',
      'FooVm expr:Btn',
      'FooVm expr:Factory',
      'FooVm expr:Mode.Fast',
      'FooVm expr:R',
      'FooVm expr:Thing',
      'FooVm extends:ViewModel',
      'FooVm supertype:Clickable',
      'FooVm type:Bar.Baz',
      'FooVm type:Base',
      'FooVm type:Flow',
      'FooVm type:Id',
      'FooVm type:Item',
      'FooVm type:List',
      'FooVm type:Map',
      'FooVm type:Other',
      'FooVm type:Repo',
      'FooVm type:String',
      'FooVm type:Widget',
    ]);
  });

  it('keeps the source line of each reference as evidence', () => {
    const vm = f.refs.find((r) => r.name === 'ViewModel')!;
    expect(vm.line).toBe(10);
    expect(f.lines[10]).toContain(': ViewModel(), Clickable {');
    expect(f.hasErrors).toBe(false);
    expect(f.loc).toBe(29);
  });

  it('counts repeated uses once with a count', () => {
    const g = facts('kotlin', 'package p\nclass A { val a: B = B(); val b: B = B() }');
    expect(g.refs.map((r) => `${r.kind}:${r.name}x${r.count}`).sort()).toEqual(['expr:Bx2', 'type:Bx2']);
  });

  it('reads annotated body-less annotation classes, which the grammar parses as expressions', () => {
    const g = facts('kotlin', 'package p\n\n@Retention(AnnotationRetention.RUNTIME)\n@Qualifier\nannotation class AppScope\n\nclass After\n');
    expect(g.decls.map((d) => `${d.kind} ${d.fqn} @${d.line} ${d.annotations.join(',')}`)).toEqual(['annotation p.AppScope @5 Retention,Qualifier', 'class p.After @7 ']);
    expect(g.refs.map((r) => `${g.decls[r.owner]!.name} ${r.kind}:${r.name}`).sort()).toEqual([
      'AppScope annotation:Qualifier',
      'AppScope annotation:Retention',
      'AppScope expr:AnnotationRetention',
    ]);
  });

  it('reads annotated declarations the grammar misparses before a top-level property', () => {
    const g = facts(
      'kotlin',
      'package p\n\n@EntryPoint\n@InstallIn(SingletonComponent::class)\ninternal interface E {\n    fun f(): HiltWorkerFactory\n}\n\nprivate const val X = 1\n',
    );
    expect(g.decls.map((d) => `${d.kind} ${d.fqn} @${d.line} ${d.annotations.join(',')}`)).toEqual(['interface p.E @5 EntryPoint,InstallIn', 'file p.SampleKt @9 ']);
    expect(g.refs.filter((r) => r.owner === 0).map((r) => `${r.kind}:${r.name}`).sort()).toEqual([
      'annotation:EntryPoint',
      'annotation:InstallIn',
      'expr:SingletonComponent',
      'type:HiltWorkerFactory',
    ]);
  });

  it('reads annotated top-level functions the grammar misparses', () => {
    const g = facts(
      'kotlin',
      'package p\n\n@OptIn(ExperimentalLayoutApi::class)\n@Composable\nprivate fun LinksPanel() {\n    FlowRow()\n}\n\nprivate const val X = 1\n',
    );
    expect(g.topLevel).toEqual(['LinksPanel', 'X']);
    expect(g.refs.map((r) => `${g.decls[r.owner]!.name} ${r.kind}:${r.name}`).sort()).toEqual([
      'Sample.kt annotation:Composable',
      'Sample.kt annotation:OptIn',
      'Sample.kt expr:ExperimentalLayoutApi',
      'Sample.kt expr:FlowRow',
    ]);
  });

  it('flags real syntax errors but not valid one-line bodies', () => {
    expect(facts('kotlin', 'object Config { const val X = 1 }').hasErrors).toBe(false);
    expect(facts('kotlin', 'class A { fun f( }').hasErrors).toBe(true);
  });

  it('handles a file with no package and backticked names', () => {
    const g = facts('kotlin', 'import a.`b`.C\nclass `My Class` : C()');
    expect(g.package).toBe('');
    expect(g.imports[0]!.name).toBe('a.b.C');
    expect(g.decls[0]!.fqn).toBe('My Class');
  });
});

describe('Java extractor', () => {
  const src = `package com.ex;
import com.ex.core.Repo;
import java.util.*;
import static com.ex.Util.helper;
import static com.ex.Consts.*;
@Singleton
public class Foo<T extends Bar> extends Base<Baz> implements Api, Other.Inner {
  @Inject Repo repo;
  private static final int MAX = 1;
  public Foo(@Named("x") Dep d) { super(d); }
  <R> List<R> load(Id id) throws IoEx {
    Widget w = (Widget) Factory.create(id);
    helper();
    if (w instanceof Other) new Thing<>();
    var c = Thing.class;
    com.ex.other.Q.run();
    Runnable r = Helper::go;
    int x = Color.RED.ordinal();
    return null;
  }
  interface Nested extends Parent {}
  enum E { A }
  record R(Rec x) {}
}
@interface Ann { }
interface Svc extends Base2 {}
`;
  let f: FileFacts;
  beforeAll(() => {
    f = facts('java', src, 'app/src/main/java/com/ex/Foo.java');
  });

  it('reads package and imports including static and wildcard', () => {
    expect(f.package).toBe('com.ex');
    expect(f.imports.map((i) => `${i.name}${i.wildcard ? '.*' : ''}${i.isStatic ? ' static' : ''}`)).toEqual([
      'com.ex.core.Repo',
      'java.util.*',
      'com.ex.Util.helper static',
      'com.ex.Consts.* static',
    ]);
  });

  it('declares classes with kinds and nesting', () => {
    expect(f.decls.map((d) => `${d.kind} ${d.fqn} outer=${d.outer}`)).toEqual([
      'class com.ex.Foo outer=-1',
      'interface com.ex.Foo.Nested outer=0',
      'enum com.ex.Foo.E outer=0',
      'record com.ex.Foo.R outer=0',
      'annotation com.ex.Ann outer=-1',
      'interface com.ex.Svc outer=-1',
    ]);
    expect(f.decls[0]!.annotations).toEqual(['Singleton']);
  });

  it('collects supertypes, types, annotations and capitalised names in code', () => {
    expect(refs(f)).toEqual([
      'Foo annotation:Inject',
      'Foo annotation:Named',
      'Foo annotation:Singleton',
      'Foo call:helper',
      'Foo expr:Color',
      'Foo expr:Factory',
      'Foo expr:Helper',
      'Foo expr:com.ex.other.Q',
      'Foo extends:Base',
      'Foo implements:Api',
      'Foo implements:Other.Inner',
      'Foo type:Bar',
      'Foo type:Baz',
      'Foo type:Dep',
      'Foo type:Id',
      'Foo type:IoEx',
      'Foo type:List',
      'Foo type:Other',
      'Foo type:Parent',
      'Foo type:Rec',
      'Foo type:Repo',
      'Foo type:Runnable',
      'Foo type:Thing',
      'Foo type:Widget',
      'Foo type:com.ex.Consts',
      'Foo type:com.ex.Util',
      'Svc extends:Base2',
    ]);
  });
});
