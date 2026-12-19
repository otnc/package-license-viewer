import { record } from "../../net";
import { parseLocatedToml } from "../pypi/toml";
import type { DependencyEntry } from "../types";
import { isPomeVersion, isSourcePath } from "./spec";

export const MANIFEST = "Pome.toml";
export const LOCKFILE = "Pome.lock";

const SECTIONS = ["dependencies", "dev-dependencies"] as const;

export type PomeDeclaration =
  | { kind: "pome"; path: string; version: string }
  | { kind: "skipped"; reason: string }
  | { kind: "unknown"; reason: string };

export class PomeEntry implements DependencyEntry {
  constructor(
    readonly name: string,
    readonly spec: string,
    readonly section: string,
    readonly line: number,
    readonly declaration: PomeDeclaration,
    readonly manifestUri: string
  ) {}
}

export function isPomeManifestPath(path: string): boolean {
  return path === MANIFEST || path.endsWith(`/${MANIFEST}`);
}

/**
 * Read `[dependencies]` and `[dev-dependencies]` of a `Pome.toml`.

 * A value is a version string or a table with `version` (and an optional `module`, the local root name, which changes nothing about the license). A Pome named in `[replace]` is built from a local directory, so it is kept as an entry but left unresolved. Invalid TOML yields no entries at all, the same rule the Cargo and Python providers follow.
 */
export function parsePomeManifest(text: string, manifestUri: string): PomeEntry[] {
  const toml = parseLocatedToml(text);
  if (!toml) return [];
  const replaced = new Set(record(toml.data.replace) ? Object.keys(toml.data.replace) : []);
  const entries: PomeEntry[] = [];
  for (const section of SECTIONS) {
    const table = toml.data[section];
    if (!record(table)) continue;
    for (const [name, value] of Object.entries(table)) {
      const line = toml.line([section, name]);
      if (line === undefined) continue;
      const version =
        typeof value === "string"
          ? value
          : record(value) && typeof value.version === "string"
            ? value.version
            : undefined;
      entries.push(
        new PomeEntry(
          name,
          version ?? "",
          section,
          line,
          declare(name, version, replaced),
          manifestUri
        )
      );
    }
  }
  return entries.sort((a, b) => a.line - b.line);
}

function declare(
  name: string,
  version: string | undefined,
  replaced: ReadonlySet<string>
): PomeDeclaration {
  if (replaced.has(name)) {
    return { kind: "skipped", reason: "replaced by a local directory (`[replace]`)" };
  }
  if (!isSourcePath(name)) return { kind: "unknown", reason: "invalid source path" };
  if (version === undefined || !isPomeVersion(version)) {
    return { kind: "unknown", reason: "missing or invalid version" };
  }
  return { kind: "pome", path: name, version };
}
