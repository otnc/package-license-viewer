import { parseSpecifierSet, type SpecifierSet } from "./spec";

export type Requirement =
  | {
      readonly kind: "index";
      readonly name: string;
      /** The specifier text as written, for display; empty when unconstrained */
      readonly spec: string;
      /** `undefined` when the text is not a valid PEP 440 specifier set */
      readonly specifiers: SpecifierSet | undefined;
    }
  /** `name @ <url>`: a direct reference, which never comes from an index */
  | { readonly kind: "direct"; readonly name: string; readonly spec: string }
  | { readonly kind: "invalid" };

const NAME_RE = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(?:\[[^\]]*\])?\s*/;

/**
 * Parse one PEP 508 dependency specifier, e.g. `requests[socks] >= 2.31, < 3 ; python_version < "3.13"`.
 * Extras and environment markers are dropped: like the Cargo provider's target-specific
 * dependencies, a dependency is annotated whatever environment it applies to.
 */
export function parseRequirement(text: string): Requirement {
  const match = NAME_RE.exec(text);
  if (!match) return { kind: "invalid" };
  const name = match[1];
  const rest = text.slice(match[0].length);
  if (rest.startsWith("@")) {
    return { kind: "direct", name, spec: rest.slice(1).trim().split(/\s/)[0] };
  }
  const markerStart = rest.indexOf(";");
  const versionPart = (markerStart === -1 ? rest : rest.slice(0, markerStart)).trim();
  // Past the name only a specifier may follow; anything else is not a requirement at all
  if (versionPart !== "" && !/^[(<>=!~]/.test(versionPart)) return { kind: "invalid" };
  // PEP 508 still allows the old `name (>=1.0)` spelling
  const spec = /^\((.*)\)$/.exec(versionPart)?.[1].trim() ?? versionPart;
  return { kind: "index", name, spec, specifiers: parseSpecifierSet(spec) };
}

/** PEP 503 normalization: how PyPI, lockfiles and installed metadata all key a project */
export function normalizeName(name: string): string {
  return name.replace(/[-_.]+/g, "-").toLowerCase();
}

/**
 * Whether a URL names the public PyPI index, in any of the forms the tools write it: the Simple
 * API (`https://pypi.org/simple`, with or without a trailing slash) or the legacy host.
 */
export function isPypiIndexUrl(url: string): boolean {
  return /^https?:\/\/(?:pypi\.org|pypi\.python\.org)\/(?:simple|pypi)\/?$/i.test(url.trim());
}
