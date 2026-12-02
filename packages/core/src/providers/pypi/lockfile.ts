import { record } from "../../net";
import { isPypiIndexUrl, normalizeName } from "./requirement";
import { constraintContains, parseVersion, type Constraint } from "./spec";
import { parseTomlData } from "./toml";

export type LockFormat = "uv.lock" | "poetry.lock" | "pdm.lock" | "pylock.toml" | "Pipfile.lock";

export interface LockedVersion {
  readonly version: string;
  /**
   * Whether the lock records PyPI as where this version came from. pdm.lock and a pylock.toml
   * entry without `index` do not say, so a pin from them is no evidence the name is public.
   */
  readonly fromPypi: boolean;
}

/** Every index-sourced version a lockfile pins, by PEP 503 name */
export type ParsedLock = ReadonlyMap<string, readonly LockedVersion[]>;

/**
 * Parse a lockfile once. None of these formats carries a license, so a lock only pins versions.
 * Git, path, URL and editable packages are left out: nothing about them can be looked up on
 * PyPI. `undefined` when the text is not a lockfile of that format at all.
 */
export function parseLock(format: LockFormat, text: string): ParsedLock | undefined {
  if (format === "Pipfile.lock") return parsePipfileLock(text);
  const data = parseTomlData(text);
  if (!data) return undefined;
  const list = format === "pylock.toml" ? data.packages : data.package;
  if (!Array.isArray(list)) return undefined;
  const versions = new Map<string, LockedVersion[]>();
  for (const pkg of list) {
    if (!record(pkg) || typeof pkg.name !== "string" || typeof pkg.version !== "string") continue;
    const fromPypi = lockedFromPypi(format, pkg);
    if (fromPypi === undefined) continue;
    const key = normalizeName(pkg.name);
    versions.set(key, [...(versions.get(key) ?? []), { version: pkg.version, fromPypi }]);
  }
  return versions;
}

/** `undefined` when the package did not come from an index at all */
function lockedFromPypi(format: LockFormat, pkg: Record<string, unknown>): boolean | undefined {
  switch (format) {
    case "uv.lock": {
      // Other sources are `{ git = … }`, `{ path = … }`, `{ editable = … }`, `{ virtual = … }`, …
      const registry = record(pkg.source) ? pkg.source.registry : undefined;
      if (typeof registry !== "string") return undefined;
      return isPypiIndexUrl(registry) ? true : undefined;
    }
    case "poetry.lock": {
      // Poetry writes `[package.source]` for everything not from PyPI
      if (!record(pkg.source)) return true;
      const { type, url } = pkg.source;
      return type === "legacy" && typeof url === "string" && isPypiIndexUrl(url) ? true : undefined;
    }
    case "pdm.lock":
      return ["git", "path", "url", "editable", "revision", "ref"].some((key) => key in pkg)
        ? undefined
        : false;
    case "pylock.toml":
      if (["vcs", "directory", "archive"].some((key) => key in pkg)) return undefined;
      if (typeof pkg.index !== "string") return false;
      return isPypiIndexUrl(pkg.index) ? true : undefined;
    case "Pipfile.lock":
      return undefined;
  }
}

function parsePipfileLock(text: string): ParsedLock | undefined {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!record(data) || !record(data._meta)) return undefined;
  const sources = (Array.isArray(data._meta.sources) ? data._meta.sources : []).filter(record);
  const sourceIsPypi = (source: Record<string, unknown> | undefined) =>
    source === undefined || (typeof source.url === "string" && isPypiIndexUrl(source.url));
  const versions = new Map<string, LockedVersion[]>();
  for (const [category, packages] of Object.entries(data)) {
    if (category === "_meta" || !record(packages)) continue;
    for (const [name, pkg] of Object.entries(packages)) {
      if (
        !record(pkg) ||
        typeof pkg.version !== "string" ||
        !pkg.version.startsWith("==") ||
        ["git", "path", "file", "editable", "ref"].some((key) => key in pkg)
      ) {
        continue;
      }
      // An entry without `index` came from the first source, as Pipenv installs it
      const source =
        typeof pkg.index === "string"
          ? sources.find((candidate) => candidate.name === pkg.index)
          : sources[0];
      if (typeof pkg.index === "string" && !source) continue;
      if (!sourceIsPypi(source)) continue;
      const key = normalizeName(name);
      versions.set(key, [
        ...(versions.get(key) ?? []),
        { version: pkg.version.slice(2).trim(), fromPypi: true },
      ]);
    }
  }
  return versions;
}

/**
 * The version a lock pins for this package, when exactly one pinned version satisfies the
 * constraint. uv.lock and poetry.lock may pin several versions of one name, one per environment
 * marker; like the Cargo provider, an ambiguous lock is not evidence of anything. An unreadable
 * constraint still accepts a single pin, unchecked.
 */
export function selectLocked(
  lock: ParsedLock | undefined,
  key: string,
  constraint: Constraint | undefined
): LockedVersion | undefined {
  const matching = (lock?.get(key) ?? []).filter((locked) => {
    if (!constraint) return true;
    const version = parseVersion(locked.version);
    return version !== undefined && constraintContains(constraint, version);
  });
  const distinct = new Set(matching.map((locked) => locked.version));
  return distinct.size === 1 ? matching[0] : undefined;
}
