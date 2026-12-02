/**
 * PEP 440 versions and specifiers, interpreted the way the `packaging` library does — independently
 * of npm, Cargo, RubyGems and Composer ranges. The saved `packaging` oracles in
 * `test/fixtures/lockfiles/pypi-*.tsv` are the reference; see `pypi-provenance.md`.
 */

export interface Version {
  readonly epoch: number;
  readonly release: readonly number[];
  readonly pre?: readonly [PreLabel, number];
  readonly post?: number;
  readonly dev?: number;
  /** Numeric parts are numbers, the rest lowercased strings */
  readonly local?: readonly (number | string)[];
}

type PreLabel = "a" | "b" | "rc";

export type Operator = "~=" | "==" | "!=" | "<=" | ">=" | "<" | ">" | "===";

export interface Specifier {
  readonly operator: Operator;
  /** The version as written, without the operator and without a trailing `.*` */
  readonly text: string;
  /** Unset only for `===`, which compares strings and accepts any text */
  readonly version?: Version;
  readonly wildcard: boolean;
}

/** Every specifier must hold. Empty means any version. */
export type SpecifierSet = readonly Specifier[];

/**
 * One of these sets must hold. PEP 440 only ever produces a single set; Poetry's `||` produces
 * several.
 */
export type Constraint = readonly SpecifierSet[];

const VERSION_BODY =
  "v?(?:(\\d+)!)?(\\d+(?:\\.\\d+)*)" +
  "(?:[-_.]?(alpha|a|beta|b|preview|pre|c|rc)[-_.]?(\\d+)?)?" +
  "(?:-(\\d+)|[-_.]?(post|rev|r)[-_.]?(\\d+)?)?" +
  "(?:[-_.]?(dev)[-_.]?(\\d+)?)?" +
  "(?:\\+([a-z0-9]+(?:[-_.][a-z0-9]+)*))?";
const VERSION_RE = new RegExp(`^\\s*${VERSION_BODY}\\s*$`, "i");
const RELEASE_ONLY_RE = /^v?(?:\d+!)?\d+(?:\.\d+)*$/i;

export function parseVersion(text: string): Version | undefined {
  const match = VERSION_RE.exec(text);
  if (!match) return undefined;
  const [, epoch, release, preLabel, preNumber, implicitPost, postLabel, postNumber, devLabel] =
    match;
  const devNumber = match[9];
  const local = match[10];
  return {
    epoch: epoch ? Number(epoch) : 0,
    release: release.split(".").map(Number),
    ...(preLabel ? { pre: [preLabelOf(preLabel), preNumber ? Number(preNumber) : 0] } : {}),
    ...(implicitPost !== undefined
      ? { post: Number(implicitPost) }
      : postLabel
        ? { post: postNumber ? Number(postNumber) : 0 }
        : {}),
    ...(devLabel ? { dev: devNumber ? Number(devNumber) : 0 } : {}),
    ...(local
      ? {
          local: local
            .toLowerCase()
            .split(/[-_.]/)
            .map((part) => (/^\d+$/.test(part) ? Number(part) : part)),
        }
      : {}),
  };
}

function preLabelOf(label: string): PreLabel {
  switch (label.toLowerCase()) {
    case "a":
    case "alpha":
      return "a";
    case "b":
    case "beta":
      return "b";
    default:
      return "rc";
  }
}

/** The canonical spelling, e.g. `1.0-1` → `1.0.post1`, `v1.0_alpha_1` → `1.0a1` */
export function formatVersion(version: Version): string {
  return (
    (version.epoch ? `${version.epoch}!` : "") +
    version.release.join(".") +
    (version.pre ? `${version.pre[0]}${version.pre[1]}` : "") +
    (version.post !== undefined ? `.post${version.post}` : "") +
    (version.dev !== undefined ? `.dev${version.dev}` : "") +
    (version.local ? `+${version.local.join(".")}` : "")
  );
}

export function isPrerelease(version: Version): boolean {
  return version.pre !== undefined || version.dev !== undefined;
}

const PRE_RANK: Record<PreLabel, number> = { a: 0, b: 1, rc: 2 };

/**
 * PEP 440 ordering. A dev release without a pre-release sorts before every pre-release of the
 * same release (`1.0.dev0 < 1.0a1`), trailing zeros of the release are insignificant, and a local
 * label sorts after the same public version.
 */
export function compareVersions(a: Version, b: Version): number {
  return (
    a.epoch - b.epoch ||
    compareRelease(a.release, b.release) ||
    comparePre(a, b) ||
    compareMissingLow(a.post, b.post) ||
    compareMissingHigh(a.dev, b.dev) ||
    compareLocal(a.local, b.local)
  );
}

function compareRelease(a: readonly number[], b: readonly number[]): number {
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function preKey(version: Version): number[] {
  if (version.pre) return [0, PRE_RANK[version.pre[0]], version.pre[1]];
  // `1.0.dev0` (dev without pre or post) sorts before `1.0a0`; a final release after any pre
  return version.post === undefined && version.dev !== undefined ? [-1] : [1];
}

function comparePre(a: Version, b: Version): number {
  const left = preKey(a);
  const right = preKey(b);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function compareMissingLow(a: number | undefined, b: number | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return a - b;
}

function compareMissingHigh(a: number | undefined, b: number | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return a - b;
}

/** Numeric segments sort after alphanumeric ones; a longer label wins a shared prefix */
function compareLocal(
  a: readonly (number | string)[] | undefined,
  b: readonly (number | string)[] | undefined
): number {
  if (!a || !b) return a ? 1 : b ? -1 : 0;
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const left = a[index];
    const right = b[index];
    if (typeof left === "number" && typeof right === "number") {
      if (left !== right) return left - right;
    } else if (typeof left === "number") return 1;
    else if (typeof right === "number") return -1;
    else if (left !== right) return left < right ? -1 : 1;
  }
  return a.length - b.length;
}

function publicVersion(version: Version): Version {
  return { ...version, local: undefined };
}

function sameBaseVersion(a: Version, b: Version): boolean {
  return a.epoch === b.epoch && compareRelease(a.release, b.release) === 0;
}

const SPECIFIER_RE = /^\s*(~=|===|==|!=|<=|>=|<|>)\s*(\S+)\s*$/;

export function parseSpecifier(text: string): Specifier | undefined {
  const match = SPECIFIER_RE.exec(text);
  if (!match) return undefined;
  const operator = match[1] as Operator;
  const versionText = match[2];
  if (operator === "===") return { operator, text: versionText, wildcard: false };
  const wildcard = versionText.endsWith(".*");
  const bare = wildcard ? versionText.slice(0, -2) : versionText;
  if (wildcard && !((operator === "==" || operator === "!=") && RELEASE_ONLY_RE.test(bare))) {
    return undefined;
  }
  const version = parseVersion(bare);
  if (!version) return undefined;
  if (version.local && operator !== "==" && operator !== "!=") return undefined;
  if (operator === "~=" && version.release.length < 2) return undefined;
  return { operator, text: bare, version, wildcard };
}

/** A comma-separated PEP 440 specifier set; empty clauses are ignored, as `packaging` does. */
export function parseSpecifierSet(text: string): SpecifierSet | undefined {
  const specifiers: Specifier[] = [];
  for (const clause of text.split(",")) {
    if (clause.trim() === "") continue;
    const specifier = parseSpecifier(clause);
    if (!specifier) return undefined;
    specifiers.push(specifier);
  }
  return specifiers;
}

/**
 * Whether `candidate` satisfies one specifier, pre-releases allowed. Choosing whether a
 * pre-release may be *selected* is `selectVersion`'s job, not this one's.
 */
export function specifierContains(specifier: Specifier, candidate: Version): boolean {
  const { operator, version } = specifier;
  if (operator === "===" || !version) {
    return formatVersion(candidate).toLowerCase() === specifier.text.toLowerCase();
  }
  switch (operator) {
    case "==":
      return equals(specifier, version, candidate);
    case "!=":
      return !equals(specifier, version, candidate);
    case "~=": {
      const prefix: Version = { epoch: version.epoch, release: version.release.slice(0, -1) };
      return (
        compareVersions(publicVersion(candidate), version) >= 0 && prefixMatches(prefix, candidate)
      );
    }
    case "<=":
      return compareVersions(publicVersion(candidate), version) <= 0;
    case ">=":
      return compareVersions(publicVersion(candidate), version) >= 0;
    case "<":
      // `<2.0` means `<2.0.dev0`, so it never admits a pre-release of 2.0 itself
      return (
        compareVersions(
          candidate,
          isPrerelease(version) ? version : { ...version, dev: 0, local: undefined }
        ) < 0
      );
    case ">":
      if (version.dev !== undefined || version.post !== undefined) {
        return compareVersions(publicVersion(candidate), version) > 0;
      }
      // `>1.0` excludes 1.0's own post-releases and local builds: everything above it that
      // shares its release and pre-release segment
      return (
        compareVersions(candidate, version) > 0 &&
        !(sameBaseVersion(candidate, version) && samePre(candidate, version))
      );
  }
}

function samePre(a: Version, b: Version): boolean {
  return a.pre === b.pre || (!!a.pre && !!b.pre && a.pre[0] === b.pre[0] && a.pre[1] === b.pre[1]);
}

function equals(specifier: Specifier, version: Version, candidate: Version): boolean {
  if (specifier.wildcard) return prefixMatches(version, candidate);
  return version.local
    ? compareVersions(candidate, version) === 0
    : compareVersions(publicVersion(candidate), version) === 0;
}

/** `==1.2.*`: the epoch matches and the release starts with `1.2`, missing parts reading as 0 */
function prefixMatches(prefix: Version, candidate: Version): boolean {
  return (
    candidate.epoch === prefix.epoch &&
    prefix.release.every((part, index) => (candidate.release[index] ?? 0) === part)
  );
}

export function setContains(specifiers: SpecifierSet, candidate: Version): boolean {
  return specifiers.every((specifier) => specifierContains(specifier, candidate));
}

export function constraintContains(constraint: Constraint, candidate: Version): boolean {
  return constraint.some((specifiers) => setContains(specifiers, candidate));
}

/** Whether a set names a pre-release itself, which lets `selectVersion` pick pre-releases */
function admitsPrereleases(specifiers: SpecifierSet): boolean {
  return specifiers.some(
    (specifier) =>
      specifier.operator !== "!=" &&
      specifier.version !== undefined &&
      isPrerelease(specifier.version)
  );
}

/**
 * The highest candidate an installer would pick. Following PEP 440, a pre-release is only chosen
 * when a specifier names one, or when no final release satisfies the set at all. With several
 * sets (Poetry's `||`), a final release from any set beats a pre-release from another.
 */
export function selectVersion<T extends { readonly version: Version }>(
  constraint: Constraint,
  candidates: readonly T[]
): T | undefined {
  const picks = constraint.flatMap((specifiers) => {
    const matching = candidates.filter((candidate) => setContains(specifiers, candidate.version));
    const finals = matching.filter((candidate) => !isPrerelease(candidate.version));
    const pool = admitsPrereleases(specifiers) || finals.length === 0 ? matching : finals;
    const best = highest(pool);
    return best ? [best] : [];
  });
  const finals = picks.filter((pick) => !isPrerelease(pick.version));
  return highest(finals.length > 0 ? finals : picks);
}

function highest<T extends { readonly version: Version }>(candidates: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const candidate of candidates) {
    if (!best || compareVersions(candidate.version, best.version) > 0) best = candidate;
  }
  return best;
}

/** Any version at all: `*` in Poetry and Pipfile, or a PEP 508 requirement with no specifier */
export const ANY_VERSION: Constraint = [[]];
