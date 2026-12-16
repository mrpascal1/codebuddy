import { parse as parseToml } from 'smol-toml';

/** One `[libraries]` entry of a version catalog. */
export interface CatalogLibrary {
  alias: string;
  group: string;
  name: string;
  version?: string;
}

export interface CatalogPlugin {
  alias: string;
  id: string;
  version?: string;
}

/** A parsed `libs.versions.toml`. Keys of the maps are accessor paths: `androidx-core-ktx` → `androidx.core.ktx`. */
export interface VersionCatalog {
  name: string;
  file: string;
  libraries: Map<string, CatalogLibrary>;
  bundles: Map<string, { alias: string; libraries: string[] }>;
  plugins: Map<string, CatalogPlugin>;
  versions: Map<string, string>;
  /** Problems found while reading, e.g. a version.ref that does not exist. */
  problems: string[];
}

/** Gradle treats `-`, `_` and `.` in aliases as the same separator. */
export function accessorKey(alias: string): string {
  return alias.replace(/[-_.]/g, '.');
}

type Toml = Record<string, unknown>;

function versionOf(v: unknown, versions: Map<string, string>, problems: string[], where: string): string | undefined {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const t = v as Toml;
    if (typeof t.ref === 'string') {
      const r = versions.get(accessorKey(t.ref));
      if (r === undefined) problems.push(`${where}: version.ref "${t.ref}" is not declared in [versions]`);
      return r;
    }
    for (const k of ['strictly', 'require', 'prefer']) if (typeof t[k] === 'string') return t[k] as string;
  }
  return undefined;
}

export function parseCatalog(name: string, file: string, text: string): VersionCatalog {
  const cat: VersionCatalog = { name, file, libraries: new Map(), bundles: new Map(), plugins: new Map(), versions: new Map(), problems: [] };
  let doc: Toml;
  try {
    doc = parseToml(text) as Toml;
  } catch (e) {
    cat.problems.push(`Could not read ${file}: ${e instanceof Error ? e.message : String(e)}`);
    return cat;
  }
  const versions = (doc.versions ?? {}) as Toml;
  for (const [alias, v] of Object.entries(versions)) {
    const value = versionOf(v, new Map(), [], alias);
    if (value !== undefined) cat.versions.set(accessorKey(alias), value);
  }
  for (const [alias, v] of Object.entries((doc.libraries ?? {}) as Toml)) {
    let group: string | undefined;
    let artifact: string | undefined;
    let version: string | undefined;
    if (typeof v === 'string') {
      [group, artifact, version] = v.split(':');
    } else if (v && typeof v === 'object') {
      const t = v as Toml;
      if (typeof t.module === 'string') [group, artifact] = t.module.split(':');
      else {
        group = typeof t.group === 'string' ? t.group : undefined;
        artifact = typeof t.name === 'string' ? t.name : undefined;
      }
      if (t.version !== undefined) version = versionOf(t.version, cat.versions, cat.problems, `libraries.${alias}`);
      else if (typeof t['version.ref'] === 'string') version = versionOf({ ref: t['version.ref'] }, cat.versions, cat.problems, `libraries.${alias}`);
    }
    if (!group || !artifact) {
      cat.problems.push(`libraries.${alias}: could not read the module coordinates`);
      continue;
    }
    cat.libraries.set(accessorKey(alias), { alias, group, name: artifact, version });
  }
  for (const [alias, v] of Object.entries((doc.bundles ?? {}) as Toml)) {
    if (!Array.isArray(v)) continue;
    cat.bundles.set(accessorKey(alias), { alias, libraries: v.filter((x): x is string => typeof x === 'string').map(accessorKey) });
  }
  for (const [alias, v] of Object.entries((doc.plugins ?? {}) as Toml)) {
    let id: string | undefined;
    let version: string | undefined;
    if (typeof v === 'string') [id, version] = v.split(':');
    else if (v && typeof v === 'object') {
      const t = v as Toml;
      id = typeof t.id === 'string' ? t.id : undefined;
      if (t.version !== undefined) version = versionOf(t.version, cat.versions, cat.problems, `plugins.${alias}`);
    }
    if (!id) {
      cat.problems.push(`plugins.${alias}: missing id`);
      continue;
    }
    cat.plugins.set(accessorKey(alias), { alias, id, version });
  }
  return cat;
}
