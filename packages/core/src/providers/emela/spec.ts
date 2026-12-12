/**
 * What counts as a source path, a version and a license expression in a Pome manifest.

 * Emela has no central registry: a Pome is named by its source path (`github.com/<owner>/<repo>[/<dir>][/vN]`) and its versions are the git tags of that repository. The rules here follow `[module.pome]` and `[pome.manifest]` of the Emela specification.
 */

/** A version as `[dependencies]` and `Pome.lock` write it: `v` plus SemVer, with no build metadata */
const POME_VERSION =
  /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** One element of a source path. Kept as narrow as the characters a git host and the proxy URL both accept */
const PATH_ELEMENT = /^[A-Za-z0-9_~-](?:[A-Za-z0-9._~-]*[A-Za-z0-9_~-])?$/;

export function isPomeVersion(version: string): boolean {
  return POME_VERSION.test(version);
}

/**
 * Whether this is a source path at all: a lowercase host with a dot, then at least one more element. `github:owner/repo` is command-line shorthand only and never appears in `Pome.toml`.
 */
export function isSourcePath(path: string): boolean {
  const elements = path.split("/");
  const host = elements[0];
  return (
    elements.length >= 2 &&
    elements.every((element) => PATH_ELEMENT.test(element)) &&
    host.includes(".") &&
    host === host.toLowerCase()
  );
}

/** The proxy's and the cache's case escaping: an uppercase letter becomes `!` plus its lowercase form */
export function escapeSourcePath(path: string): string {
  return path.replace(/[A-Z]/g, (letter) => `!${letter.toLowerCase()}`);
}

/**
 * Where a github.com Pome lives: the repository, and the directory inside it for a directory Pome. A trailing `/vN` is the major version, not a directory. Other hosts cannot hold directory Pomes, and nothing here guesses how to browse them.
 */
export function githubLocation(
  path: string
): { owner: string; repo: string; directory?: string } | undefined {
  const elements = path.split("/");
  if (elements[0] !== "github.com" || elements.length < 3) return undefined;
  const rest = elements.slice(3);
  if (rest.length > 0 && /^v[2-9]$|^v[1-9]\d+$/.test(rest[rest.length - 1])) rest.pop();
  return {
    owner: elements[1],
    repo: elements[2],
    ...(rest.length > 0 ? { directory: rest.join("/") } : {}),
  };
}

/**
 * Whether `text` follows the syntax of an SPDX license expression, the way `emela` checks `[pome].license`.

 * Identifiers are not checked against the SPDX License List: any run of letters, digits, `-` and `.` is one, optionally followed by `+`. `LicenseRef-` references may carry a `DocumentRef-<id>:` prefix. `WITH` takes an exception identifier on its right and a simple license on its left; operators are upper case. A value that fails this check is treated as declaring no license, as the compiler does for a dependency.
 */
export function isLicenseExpression(text: string): boolean {
  const tokens = tokenize(text);
  let next = 0;
  const peek = () => tokens[next];
  const operator = (op: string) => {
    if (peek() !== op) return false;
    next++;
    return true;
  };
  const term = (): boolean => {
    const token = peek();
    if (token === "(") {
      next++;
      if (!expression() || peek() !== ")") return false;
      next++;
      return true;
    }
    if (token === undefined || !isSimple(token)) return false;
    next++;
    if (!operator("WITH")) return true;
    const exception = peek();
    if (exception === undefined || !isId(exception)) return false;
    next++;
    return true;
  };
  const and = (): boolean => {
    if (!term()) return false;
    while (operator("AND")) if (!term()) return false;
    return true;
  };
  const expression = (): boolean => {
    if (!and()) return false;
    while (operator("OR")) if (!and()) return false;
    return true;
  };
  return expression() && next === tokens.length;
}

function tokenize(text: string): string[] {
  return text.split(/(\(|\))|\s+/).filter((token): token is string => !!token);
}

function isOperator(word: string): boolean {
  return word === "AND" || word === "OR" || word === "WITH";
}

function isIdString(word: string): boolean {
  return /^[A-Za-z0-9.-]+$/.test(word);
}

function isId(word: string): boolean {
  return !isOperator(word) && isIdString(word);
}

function isSimple(word: string): boolean {
  if (isOperator(word)) return false;
  if (word.startsWith("LicenseRef-") || word.startsWith("DocumentRef-")) {
    let reference = word;
    if (word.startsWith("DocumentRef-")) {
      const colon = word.indexOf(":");
      if (colon < 0 || !isIdString(word.slice("DocumentRef-".length, colon))) return false;
      reference = word.slice(colon + 1);
    }
    return reference.startsWith("LicenseRef-") && isIdString(reference.slice("LicenseRef-".length));
  }
  return isIdString(word.endsWith("+") ? word.slice(0, -1) : word);
}
