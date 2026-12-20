import { Node, parseTree } from "jsonc-parser";
import type { DependencyEntry, TextDocumentLike } from "../types";

export interface NpmParseOptions {
  /** Top-level sections that are always annotated */
  readonly sections: readonly string[];
  /** Also pick up any other section whose name ends with `dependencies` */
  readonly autoDetectSections: boolean;
}

/**
 * Extract dependencies from a package.json.

 * Uses the jsonc-parser AST so half-typed, temporarily invalid JSON still yields whatever can be read.
 */
export function parsePackageJson(
  document: TextDocumentLike,
  options: NpmParseOptions
): DependencyEntry[] {
  const root = parseTree(document.getText());
  if (!root || root.type !== "object" || !root.children) {
    return [];
  }

  const wanted = new Set(options.sections);
  const entries: DependencyEntry[] = [];

  for (const property of root.children) {
    if (property.type !== "property" || !property.children || property.children.length < 2) {
      continue;
    }
    const [keyNode, valueNode] = property.children;
    const section = keyNode.value;
    if (typeof section !== "string" || valueNode.type !== "object") {
      continue;
    }
    if (!wanted.has(section) && !(options.autoDetectSections && isDependencySection(section))) {
      continue;
    }
    collectSection(document, valueNode, section, entries);
  }

  return entries;
}

/** Does this section name end in `dependencies`? (peerDependencies, myCustomDependencies, …) */
function isDependencySection(name: string): boolean {
  return /dependencies$/i.test(name);
}

function collectSection(
  document: TextDocumentLike,
  objectNode: Node,
  section: string,
  out: DependencyEntry[]
): void {
  if (section === "overrides") {
    collectOverrides(document, objectNode, undefined, out);
    return;
  }
  for (const property of objectNode.children ?? []) {
    if (property.type !== "property" || !property.children || property.children.length < 2) {
      continue;
    }
    const [keyNode, valueNode] = property.children;
    const name = keyNode.value;
    const spec = valueNode.value;
    // Non-string values are configuration, not dependencies — peerDependenciesMeta for instance
    if (typeof name !== "string" || typeof spec !== "string" || name.length === 0) {
      continue;
    }
    const line = document.positionAt(property.offset + property.length).line;
    out.push({ name, spec, section, line });
  }
}

/**
 * Collect npm `overrides` entries, which nest in a way ordinary dependency
 * sections do not:
 *
 * ```jsonc
 * "overrides": {
 *   "foo": "^1.0.0",                 // override foo wherever it appears
 *   "@scope/bar@^2.0.0": "^3.0.0",   // only the ^2 line of @scope/bar
 *   "baz": { ".": "^4.0.0", "qux": "^5.0.0" } // baz itself, and baz's qux
 * }
 * ```
 *
 * A version qualifier on a key (`name@range`) selects which copies are
 * overridden; the package to annotate is still just `name`. Inside a nested
 * object, `"."` refers to the parent package itself.
 */
function collectOverrides(
  document: TextDocumentLike,
  objectNode: Node,
  parentName: string | undefined,
  out: DependencyEntry[]
): void {
  for (const property of objectNode.children ?? []) {
    if (property.type !== "property" || !property.children || property.children.length < 2) {
      continue;
    }
    const [keyNode, valueNode] = property.children;
    const key = keyNode.value;
    if (typeof key !== "string" || key.length === 0) {
      continue;
    }
    const name = key === "." ? parentName : stripVersionQualifier(key);
    if (!name) {
      continue;
    }
    if (valueNode.type === "object") {
      collectOverrides(document, valueNode, name, out);
      continue;
    }
    const spec = valueNode.value;
    if (typeof spec !== "string") {
      continue;
    }
    const line = document.positionAt(property.offset + property.length).line;
    out.push({ name, spec, section: "overrides", line });
  }
}

/** `foo@^2.0.0` → `foo`, `@scope/foo@^2.0.0` → `@scope/foo`, plain names unchanged */
function stripVersionQualifier(key: string): string {
  const at = key.lastIndexOf("@");
  if (at <= 0) {
    return key;
  }
  const qualifier = key.slice(at + 1);
  // Only strip when what follows the `@` looks like a version or range, so a
  // stray `@` in a name is left alone.
  return /^[\d^~<>=*x]/i.test(qualifier) ? key.slice(0, at) : key;
}
