import {
  ANY_VERSION,
  parseSpecifier,
  parseVersion,
  type Constraint,
  type Specifier,
  type SpecifierSet,
} from "./spec";

/**
 * Translate a constraint written in `[tool.poetry]` into PEP 440 terms. Poetry accepts PEP 440
 * specifiers plus its own forms, following poetry-core's `parse_constraint`:
 * - `^1.2.3` → `>=1.2.3,<2.0.0`; the first non-zero part given is the one that may not change
 *   (`^0.2.3` → `<0.3.0`, `^0.0.3` → `<0.0.4`, `^0.0` → `<0.1`, `^0` → `<1`)
 * - `~1.2.3` → `>=1.2.3,<1.3.0`, `~1` → `>=1,<2`
 * - a bare `1.2.3` means `==1.2.3`, a bare `1.2.*` means `==1.2.*`, and `=` means `==`
 * - `,` or whitespace joins requirements; `||` (or `|`) separates alternatives; `*` is anything
 *
 * `undefined` when any part cannot be read.
 */
export function parsePoetryConstraint(text: string): Constraint | undefined {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed === "*") return ANY_VERSION;
  const alternatives: SpecifierSet[] = [];
  for (const alternative of trimmed.split(/\|\|?/)) {
    const specifiers: Specifier[] = [];
    const atoms = alternative
      .replace(/(\^|~=|~|===|==|!=|<=|>=|<|>|=)\s+/g, "$1")
      .split(/[\s,]+/)
      .filter((atom) => atom.length > 0);
    if (atoms.length === 0) return undefined;
    for (const atom of atoms) {
      const translated = translateAtom(atom);
      if (!translated) return undefined;
      specifiers.push(...translated);
    }
    alternatives.push(specifiers);
  }
  return alternatives;
}

function translateAtom(atom: string): Specifier[] | undefined {
  if (atom === "*") return [];
  if (atom.startsWith("^")) return bounded(atom.slice(1), caretUpperBound);
  if (atom.startsWith("~") && !atom.startsWith("~="))
    return bounded(atom.slice(1), tildeUpperBound);
  const operator = /^(~=|===|==|!=|<=|>=|<|>|=)/.exec(atom)?.[1];
  const pep440 = operator === undefined ? `==${atom}` : operator === "=" ? `=${atom}` : atom;
  const specifier = parseSpecifier(pep440);
  return specifier ? [specifier] : undefined;
}

function bounded(
  versionText: string,
  upperBound: (release: readonly number[]) => number[]
): Specifier[] | undefined {
  const version = parseVersion(versionText);
  if (!version || version.local) return undefined;
  const lower = parseSpecifier(`>=${versionText}`);
  const upper = parseSpecifier(
    `<${version.epoch ? `${version.epoch}!` : ""}${upperBound(version.release).join(".")}`
  );
  return lower && upper ? [lower, upper] : undefined;
}

function caretUpperBound(release: readonly number[]): number[] {
  const [major, minor, patch] = release;
  if (major > 0 || minor === undefined) return [major + 1, 0, 0];
  if (minor > 0 || patch === undefined) return [0, minor + 1, 0];
  return [0, 0, patch + 1];
}

function tildeUpperBound(release: readonly number[]): number[] {
  const [major, minor = 0] = release;
  return release.length === 1 ? [major + 1, 0, 0] : [major, minor + 1, 0];
}
