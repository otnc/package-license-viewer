import { record } from "../../net";
import { PypiEntry, type PypiDeclaration } from "./entry";
import { parsePoetryConstraint } from "./poetry";
import { isPypiIndexUrl, normalizeName, parseRequirement } from "./requirement";
import type { Constraint } from "./spec";
import { parseLocatedToml, valueAt, type TomlPath } from "./toml";

/** What a tool's own table says about where one package comes from */
type SourceOverride =
  | { readonly kind: "direct"; readonly reason: string }
  | { readonly kind: "index"; readonly pypiOnly: boolean };

/**
 * Read every dependency a `pyproject.toml` declares, whichever tool manages it:
 * - PEP 621 `[project]` `dependencies` and `optional-dependencies` (uv, Poetry 2, PDM, Hatch, …)
 * - PEP 735 `[dependency-groups]`
 * - Poetry's `[tool.poetry.dependencies]`, `dev-dependencies` and `group.<name>.dependencies`
 * - PDM's `[tool.pdm.dev-dependencies]` and uv's legacy `[tool.uv].dev-dependencies`
 * - `[build-system].requires`
 *
 * `[tool.uv.sources]` and Poetry's dependency tables turn a package into a git/path/URL/workspace
 * dependency or tie it to a named index. A non-PyPI index that packages may be found on without
 * being tied to it (anything but uv's or Poetry's `explicit` indexes) makes every package
 * `pypiOnly: false`, since any of them could then be a private one.
 */
export function parsePyproject(text: string, manifestUri: string): PypiEntry[] {
  const toml = parseLocatedToml(text);
  if (!toml) return [];
  const { data } = toml;
  const defaultPypiOnly = !hasSharedCustomIndex(data);
  const uvSources = uvSourceOverrides(data);
  const poetryTables = poetryDependencyTables(data);
  const poetrySources = poetrySourceUrls(data);
  const entries: PypiEntry[] = [];

  const add = (
    name: string,
    spec: string,
    section: string,
    path: TomlPath,
    declaration: PypiDeclaration
  ) => {
    const line = toml.line(path);
    if (line !== undefined) {
      entries.push(new PypiEntry(name, spec, section, line, declaration, manifestUri, "pyproject"));
    }
  };

  const addPep508List = (path: TomlPath, section: string, useSources: boolean) => {
    const list = valueAt(data, path);
    if (!Array.isArray(list)) return;
    list.forEach((item, index) => {
      // PDM's dev-dependencies also take pip-style `-e <path>` lines; those are local
      if (typeof item !== "string" || /^\s*-e\s/.test(item)) return;
      const requirement = parseRequirement(item);
      if (requirement.kind === "invalid") return;
      const elementPath = [...path, index];
      if (requirement.kind === "direct") {
        add(requirement.name, requirement.spec, section, elementPath, {
          kind: "direct",
          reason: "direct URL reference",
        });
        return;
      }
      const constraint = requirement.specifiers ? [requirement.specifiers] : undefined;
      const override = useSources
        ? (uvSources.get(normalizeName(requirement.name)) ??
          poetryOverride(poetryTables.get(normalizeName(requirement.name)), poetrySources))
        : undefined;
      add(
        requirement.name,
        requirement.spec,
        section,
        elementPath,
        withOverride(constraint, defaultPypiOnly, override)
      );
    });
  };

  addPep508List(["project", "dependencies"], "project.dependencies", true);
  for (const extra of keysOf(valueAt(data, ["project", "optional-dependencies"]))) {
    addPep508List(
      ["project", "optional-dependencies", extra],
      `project.optional-dependencies.${extra}`,
      true
    );
  }
  for (const group of keysOf(data["dependency-groups"])) {
    addPep508List(["dependency-groups", group], `dependency-groups.${group}`, true);
  }
  for (const group of keysOf(valueAt(data, ["tool", "pdm", "dev-dependencies"]))) {
    addPep508List(
      ["tool", "pdm", "dev-dependencies", group],
      `tool.pdm.dev-dependencies.${group}`,
      false
    );
  }
  addPep508List(["tool", "uv", "dev-dependencies"], "tool.uv.dev-dependencies", true);
  addPep508List(["build-system", "requires"], "build-system.requires", false);

  for (const [section, path] of poetryDependencySections(data)) {
    const table = valueAt(data, path);
    for (const name of keysOf(table)) {
      if (name.toLowerCase() === "python") continue;
      const value = (table as Record<string, unknown>)[name];
      const read = readPoetryDependency(value, poetrySources, defaultPypiOnly);
      if (read) add(name, read.spec, section, [...path, name], read.declaration);
    }
  }
  return entries;
}

function keysOf(value: unknown): string[] {
  return record(value) ? Object.keys(value) : [];
}

function withOverride(
  constraint: Constraint | undefined,
  defaultPypiOnly: boolean,
  override: SourceOverride | undefined
): PypiDeclaration {
  if (override?.kind === "direct") return override;
  return {
    kind: "index",
    constraint,
    pypiOnly: override ? override.pypiOnly : defaultPypiOnly,
  };
}

/** Whether any configured index may serve packages that are not explicitly tied to it */
function hasSharedCustomIndex(data: Record<string, unknown>): boolean {
  const customUrl = (url: unknown) => typeof url === "string" && !isPypiIndexUrl(url);
  const uv = valueAt(data, ["tool", "uv"]);
  if (record(uv)) {
    if (customUrl(uv["index-url"])) return true;
    if (Array.isArray(uv["extra-index-url"]) && uv["extra-index-url"].some(customUrl)) return true;
    if (
      Array.isArray(uv.index) &&
      uv.index.some((index) => record(index) && index.explicit !== true && customUrl(index.url))
    ) {
      return true;
    }
  }
  const poetrySources = valueAt(data, ["tool", "poetry", "source"]);
  if (
    Array.isArray(poetrySources) &&
    poetrySources.some(
      (source) => record(source) && source.priority !== "explicit" && customUrl(source.url)
    )
  ) {
    return true;
  }
  const pdmSources = valueAt(data, ["tool", "pdm", "source"]);
  return (
    Array.isArray(pdmSources) &&
    pdmSources.some((source) => record(source) && customUrl(source.url))
  );
}

function uvSourceOverrides(data: Record<string, unknown>): Map<string, SourceOverride> {
  const indexes = valueAt(data, ["tool", "uv", "index"]);
  const indexUrl = (name: unknown) =>
    Array.isArray(indexes)
      ? indexes.find((index) => record(index) && index.name === name)?.url
      : undefined;
  const overrides = new Map<string, SourceOverride>();
  const sources = valueAt(data, ["tool", "uv", "sources"]);
  for (const name of keysOf(sources)) {
    const value = (sources as Record<string, unknown>)[name];
    // A list holds one source per environment marker; any non-index one makes the package local
    const tables = (Array.isArray(value) ? value : [value]).filter(record);
    if (tables.some((table) => ["git", "path", "url", "workspace"].some((key) => key in table))) {
      overrides.set(normalizeName(name), {
        kind: "direct",
        reason: "git, path, URL or workspace source in [tool.uv.sources]",
      });
    } else if (tables.some((table) => "index" in table)) {
      const pypiOnly = tables.every((table) => {
        const url = indexUrl(table.index);
        return typeof url === "string" && isPypiIndexUrl(url);
      });
      overrides.set(normalizeName(name), { kind: "index", pypiOnly });
    }
  }
  return overrides;
}

function poetrySourceUrls(data: Record<string, unknown>): Map<string, string> {
  const urls = new Map<string, string>();
  const sources = valueAt(data, ["tool", "poetry", "source"]);
  if (Array.isArray(sources)) {
    for (const source of sources) {
      if (record(source) && typeof source.name === "string" && typeof source.url === "string") {
        urls.set(source.name.toLowerCase(), source.url);
      }
    }
  }
  return urls;
}

function poetryDependencySections(data: Record<string, unknown>): [string, TomlPath][] {
  const sections: [string, TomlPath][] = [
    ["tool.poetry.dependencies", ["tool", "poetry", "dependencies"]],
    ["tool.poetry.dev-dependencies", ["tool", "poetry", "dev-dependencies"]],
  ];
  for (const group of keysOf(valueAt(data, ["tool", "poetry", "group"]))) {
    sections.push([
      `tool.poetry.group.${group}.dependencies`,
      ["tool", "poetry", "group", group, "dependencies"],
    ]);
  }
  return sections;
}

/** Every Poetry dependency table by name, which Poetry 2 also applies to `[project]` entries */
function poetryDependencyTables(data: Record<string, unknown>): Map<string, unknown> {
  const tables = new Map<string, unknown>();
  for (const [, path] of poetryDependencySections(data)) {
    const table = valueAt(data, path);
    for (const name of keysOf(table)) {
      tables.set(normalizeName(name), (table as Record<string, unknown>)[name]);
    }
  }
  return tables;
}

function poetryOverride(
  value: unknown,
  sourceUrls: ReadonlyMap<string, string>
): SourceOverride | undefined {
  const tables = (Array.isArray(value) ? value : [value]).filter(record);
  if (tables.some((table) => ["git", "path", "url"].some((key) => key in table))) {
    return { kind: "direct", reason: "git, path or URL dependency" };
  }
  const named = tables.filter((table) => typeof table.source === "string");
  if (named.length === 0) return undefined;
  return {
    kind: "index",
    pypiOnly: named.every((table) => {
      const source = String(table.source).toLowerCase();
      const url = sourceUrls.get(source);
      return url === undefined ? source === "pypi" : isPypiIndexUrl(url);
    }),
  };
}

function readPoetryDependency(
  value: unknown,
  sourceUrls: ReadonlyMap<string, string>,
  defaultPypiOnly: boolean
): { spec: string; declaration: PypiDeclaration } | undefined {
  if (typeof value === "string") {
    return {
      spec: value,
      declaration: {
        kind: "index",
        constraint: parsePoetryConstraint(value),
        pypiOnly: defaultPypiOnly,
      },
    };
  }
  const tables = (Array.isArray(value) ? value : [value]).filter(record);
  if (tables.length === 0) return undefined;
  const override = poetryOverride(value, sourceUrls);
  if (override?.kind === "direct") return { spec: "", declaration: override };
  // A list of tables is Poetry's "multiple constraints" form: one per Python or platform marker
  const versions = tables.map((table) => (typeof table.version === "string" ? table.version : "*"));
  const constraints = versions.map(parsePoetryConstraint);
  const constraint = constraints.every((part) => part !== undefined)
    ? constraints.flatMap((part) => part ?? [])
    : undefined;
  return {
    spec: versions.join(" || "),
    declaration: withOverride(constraint, defaultPypiOnly, override),
  };
}
