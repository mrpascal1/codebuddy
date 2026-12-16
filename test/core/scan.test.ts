import { describe, expect, it } from 'vitest';
import { fileURLToPath } from 'node:url';
import { NodeFsSource } from '@/core/fs/nodeSource';
import { classifyFile, isPathIncluded, shouldEnterDir } from '@/core/scan/ignore';

const MINI = fileURLToPath(new URL('../fixtures/synthetic/mini-app', import.meta.url));

async function list(includeGenerated: boolean) {
  const out: string[] = [];
  for await (const f of new NodeFsSource(MINI).files({ includeGenerated })) out.push(`${f.kind} ${f.path}`);
  return out.sort();
}

describe('classifyFile', () => {
  it.each([
    ['settings.gradle.kts', 'gradle-kts'],
    ['app/build.gradle', 'gradle-groovy'],
    ['a/B.kt', 'kotlin'],
    ['buildSrc/src/main/kotlin/conv.kts', 'kotlin'],
    ['a/B.java', 'java'],
    ['gradle/libs.versions.toml', 'version-catalog'],
    ['gradle.properties', 'properties'],
    ['app/src/main/AndroidManifest.xml', 'manifest'],
    ['README.md', undefined],
  ])('%s → %s', (path, kind) => expect(classifyFile(path)).toBe(kind));
});

describe('ignore rules', () => {
  it('skips build/ unless generated code is on, and then only build/generated', () => {
    expect(shouldEnterDir('app', 'build', { includeGenerated: false })).toBe(false);
    expect(shouldEnterDir('app', 'build', { includeGenerated: true })).toBe(true);
    expect(shouldEnterDir('app/build', 'generated', { includeGenerated: true })).toBe(true);
    expect(shouldEnterDir('app/build', 'intermediates', { includeGenerated: true })).toBe(false);
    expect(shouldEnterDir('app/build/generated', 'ksp', { includeGenerated: true })).toBe(true);
    expect(shouldEnterDir('', '.git', { includeGenerated: true })).toBe(false);
  });
  it('isPathIncluded agrees with the walker for upload-style paths', () => {
    expect(isPathIncluded('app/build/generated/ksp/X.kt', { includeGenerated: false })).toBe(false);
    expect(isPathIncluded('app/build/generated/ksp/X.kt', { includeGenerated: true })).toBe(true);
    expect(isPathIncluded('app/build/intermediates/X.java', { includeGenerated: true })).toBe(false);
    expect(isPathIncluded('.gradle/X.kt', { includeGenerated: true })).toBe(false);
    expect(isPathIncluded('app/src/main/java/X.kt', { includeGenerated: false })).toBe(true);
  });
});

describe('NodeFsSource on mini-app', () => {
  it('lists only source and build files by default', async () => {
    expect(await list(false)).toEqual([
      'gradle-groovy core/data/build.gradle',
      'gradle-kts app/build.gradle.kts',
      'gradle-kts build.gradle.kts',
      'gradle-kts settings.gradle.kts',
      'java core/data/src/main/java/com/example/data/UserRepository.java',
      'kotlin app/src/main/java/com/example/app/MainViewModel.kt',
      'version-catalog gradle/libs.versions.toml',
    ]);
  });
  it('adds build/generated when asked', async () => {
    expect(await list(true)).toContain('kotlin app/build/generated/ksp/debug/kotlin/com/example/app/MainViewModel_Factory.kt');
    expect((await list(true)).some((l) => l.includes('intermediates'))).toBe(false);
  });
});
