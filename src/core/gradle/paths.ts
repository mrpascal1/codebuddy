/** Joins project-relative paths with `/`, resolving `.` and `..`. Returns undefined when the result leaves the opened folder. */
export function joinPath(base: string, rel: string): string | undefined {
  const parts = rel.startsWith('/') ? [] : base.split('/').filter(Boolean);
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}

export function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

export function basename(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** `:core:data` → `core/data` */
export function defaultProjectDir(buildDir: string, gradlePath: string): string {
  const rel = gradlePath.split(':').filter(Boolean).join('/');
  return [buildDir, rel].filter(Boolean).join('/');
}

/** `data-test` → `dataTest`, the name Gradle's typesafe project accessors use. */
export function accessorName(segment: string): string {
  return segment.replace(/[-_]+([a-zA-Z0-9])/g, (_, c: string) => c.toUpperCase());
}

export function isUnder(path: string, dir: string): boolean {
  return dir === '' || path === dir || path.startsWith(`${dir}/`);
}
