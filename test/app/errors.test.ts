import { describe, expect, it } from 'vitest';
import { isOutOfMemory, NoProjectError } from '@/app/analysis/errors';
import { WorkerCrash } from '@/workers/crash';
import { CHUNK_ITEMS, joinLarge, splitLarge } from '@/workers/chunks';

describe('isOutOfMemory', () => {
  it('treats a worker that stopped without a message as out of memory', () => {
    expect(isOutOfMemory(new WorkerCrash(''))).toBe(true);
    expect(isOutOfMemory(new WorkerCrash('Uncaught RangeError: Out of memory'))).toBe(true);
    expect(isOutOfMemory(new WorkerCrash('Uncaught TypeError: x is undefined'))).toBe(false);
  });
  it('recognises refused allocations', () => {
    expect(isOutOfMemory(new RangeError('Invalid array length'))).toBe(true);
    expect(isOutOfMemory(new RangeError('Invalid string length'))).toBe(true);
    expect(isOutOfMemory(new RangeError('Array buffer allocation failed'))).toBe(true);
    expect(isOutOfMemory(new Error('out of memory'))).toBe(true);
  });
  it('leaves other errors alone', () => {
    expect(isOutOfMemory(new RangeError('Maximum call stack size exceeded'))).toBe(false);
    expect(isOutOfMemory(new Error('Could not read file'))).toBe(false);
    expect(isOutOfMemory('memory')).toBe(false);
    expect(isOutOfMemory(new NoProjectError('empty', 'x', {}))).toBe(false);
  });
});

describe('NoProjectError', () => {
  it('names the folder', () => {
    expect(new NoProjectError('empty', 'docs', {}).message).toBe('Nothing to read in docs');
    expect(new NoProjectError('no-gradle', 'src', { java: 2 }).message).toBe('No Gradle project found in src');
  });
});

describe('chunked worker replies', () => {
  it('splits long arrays out and joins them back exactly', () => {
    const long = Array.from({ length: CHUNK_ITEMS * 2 + 5 }, (_, i) => ({ i }));
    const value = { a: long, b: { c: [1, 2, 3], d: Array.from({ length: CHUNK_ITEMS + 1 }, (_, i) => i) }, e: 'x', f: null };
    const { skeleton, arrays } = splitLarge(value, CHUNK_ITEMS);
    expect(arrays.length).toBe(2);
    expect(JSON.stringify(skeleton).length).toBeLessThan(200);
    expect(joinLarge(skeleton, arrays)).toEqual(value);
  });
  it('leaves small values as they are', () => {
    const value = { a: [1, 2], b: { c: 'x' } };
    const { skeleton, arrays } = splitLarge(value, CHUNK_ITEMS);
    expect(arrays).toEqual([]);
    expect(joinLarge(skeleton, arrays)).toEqual(value);
  });
});
