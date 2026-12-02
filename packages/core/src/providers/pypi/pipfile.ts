import { record } from "../../net";
import { PypiEntry, type PypiDeclaration } from "./entry";
import { isPypiIndexUrl } from "./requirement";
import { parseSpecifierSet } from "./spec";
import { parseLocatedToml } from "./toml";

/** Top-level Pipfile tables that are not package categories */
const NON_CATEGORY_TABLES = new Set(["source", "requires", "pipenv", "scripts"]);

/**
 * Read a Pipfile. `[packages]`, `[dev-packages]` and any custom category table list packages;
 * a value is `"*"`, a PEP 440 specifier set, or a table with `version`, `index`, `git`, `path`,
 * `file`, … Pipenv installs a package without an `index` from the first `[[source]]`, so a first
 * source other than PyPI makes those packages `pypiOnly: false`; a package's own `index` decides
 * for that package.
 */
export function parsePipfile(text: string, manifestUri: string): PypiEntry[] {
  const toml = parseLocatedToml(text);
  if (!toml) return [];
  const { data } = toml;
  const sources = (Array.isArray(data.source) ? data.source : []).filter(record);
  const firstUrl = sources[0]?.url;
  const defaultPypiOnly = typeof firstUrl !== "string" || isPypiIndexUrl(firstUrl);
  const indexIsPypi = (name: string) => {
    const url = sources.find((source) => source.name === name)?.url;
    return typeof url === "string" && isPypiIndexUrl(url);
  };
  const entries: PypiEntry[] = [];
  for (const [category, table] of Object.entries(data)) {
    if (NON_CATEGORY_TABLES.has(category) || !record(table)) continue;
    for (const [name, value] of Object.entries(table)) {
      const line = toml.line([category, name]);
      const read = readPipfileValue(value, defaultPypiOnly, indexIsPypi);
      if (line !== undefined && read) {
        entries.push(
          new PypiEntry(name, read.spec, category, line, read.declaration, manifestUri, "pipfile")
        );
      }
    }
  }
  return entries;
}

function readPipfileValue(
  value: unknown,
  defaultPypiOnly: boolean,
  indexIsPypi: (name: string) => boolean
): { spec: string; declaration: PypiDeclaration } | undefined {
  const table = record(value) ? value : undefined;
  if (table && ["git", "path", "file", "hg", "svn", "bzr"].some((key) => key in table)) {
    return { spec: "", declaration: { kind: "direct", reason: "VCS, path or file dependency" } };
  }
  if (!table && typeof value !== "string") return undefined;
  const spec =
    typeof value === "string" ? value : typeof table?.version === "string" ? table.version : "*";
  const trimmed = spec.trim();
  const specifiers = trimmed === "*" ? [] : parseSpecifierSet(trimmed);
  return {
    spec,
    declaration: {
      kind: "index",
      constraint: specifiers ? [specifiers] : undefined,
      pypiOnly: typeof table?.index === "string" ? indexIsPypi(table.index) : defaultPypiOnly,
    },
  };
}
