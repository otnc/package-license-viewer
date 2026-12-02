import { getStaticTOMLValue, parseTOML, type AST } from "toml-eslint-parser";
import { record } from "../../net";

export type TomlPath = readonly (string | number)[];

export interface LocatedToml {
  readonly data: Record<string, unknown>;
  /** Zero-based line of the key, table header or array element at `path` */
  line(path: TomlPath): number | undefined;
}

/**
 * Parse TOML and remember where every key and array element starts, so a manifest reader can
 * work on plain values and still annotate the right line. Invalid TOML yields `undefined`, never
 * a partial result — the same rule the Cargo provider follows.
 */
export function parseLocatedToml(text: string): LocatedToml | undefined {
  let ast: AST.TOMLProgram;
  let data: unknown;
  try {
    ast = parseTOML(text, { tomlVersion: "1.0" });
    data = getStaticTOMLValue(ast);
  } catch {
    return undefined;
  }
  if (!record(data)) return undefined;
  const lines = new Map<string, number>();
  const mark = (path: TomlPath, node: AST.TOMLNode) => {
    const key = JSON.stringify(path);
    if (!lines.has(key)) lines.set(key, node.loc.start.line - 1);
  };
  const visitValue = (node: AST.TOMLContentNode, path: TomlPath) => {
    if (node.type === "TOMLArray") {
      node.elements.forEach((element, index) => {
        mark([...path, index], element);
        visitValue(element, [...path, index]);
      });
    } else if (node.type === "TOMLInlineTable") {
      for (const child of node.body) visitKeyValue(child, path);
    }
  };
  const visitKeyValue = (node: AST.TOMLKeyValue, base: TomlPath) => {
    const path = [...base, ...getStaticTOMLValue(node.key)];
    mark(path, node);
    visitValue(node.value, path);
  };
  for (const node of ast.body[0].body) {
    if (node.type === "TOMLTable") {
      mark(node.resolvedKey, node);
      for (const child of node.body) visitKeyValue(child, node.resolvedKey);
    } else {
      visitKeyValue(node, []);
    }
  }
  return { data, line: (path) => lines.get(JSON.stringify(path)) };
}

/** Plain TOML values, for files whose positions nobody needs (lockfiles) */
export function parseTomlData(text: string): Record<string, unknown> | undefined {
  try {
    const data: unknown = getStaticTOMLValue(parseTOML(text, { tomlVersion: "1.0" }));
    return record(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

/** The value at `path`, or `undefined` when any step is missing or of the wrong kind */
export function valueAt(data: unknown, path: TomlPath): unknown {
  let value = data;
  for (const part of path) {
    if (typeof part === "number" ? !Array.isArray(value) : !record(value)) return undefined;
    value = (value as Record<string | number, unknown>)[part];
  }
  return value;
}
