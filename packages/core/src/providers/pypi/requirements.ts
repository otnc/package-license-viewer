import { PypiEntry } from "./entry";
import { isPypiIndexUrl, parseRequirement } from "./requirement";

/**
 * Read a pip requirements file (`requirements.txt`, pip-tools' `requirements.in`, …) the way pip
 * splits it: `\` continues a line, `#` after whitespace starts a comment, and option lines are
 * not requirements. `-r`/`-c` includes are not followed, the same way the Ruby provider does not
 * follow `eval_gemfile`. `-e` editables, bare paths, URLs and archives name no index package and
 * are left out. Per-requirement options such as `--hash` are dropped.
 *
 * `--index-url` or `--extra-index-url` pointing anywhere but PyPI makes every package
 * `pypiOnly: false`, wherever the option appears in the file — pip reads all options first.
 */
export function parseRequirementsTxt(text: string, manifestUri: string): PypiEntry[] {
  const logicalLines = joinContinuations(text.split(/\r?\n/));
  const pypiOnly = !logicalLines.some(({ text: line }) => configuresCustomIndex(line));
  const entries: PypiEntry[] = [];
  for (const { text: raw, line } of logicalLines) {
    const content = raw.replace(/(^|\s)#.*$/, "").trim();
    if (content === "" || content.startsWith("-") || looksLikeLocation(content)) continue;
    const requirement = parseRequirement(content.split(/\s--?[A-Za-z]/)[0]);
    if (requirement.kind === "invalid") continue;
    entries.push(
      new PypiEntry(
        requirement.name,
        requirement.spec,
        "requirements",
        line,
        requirement.kind === "direct"
          ? { kind: "direct", reason: "direct URL reference" }
          : {
              kind: "index",
              constraint: requirement.specifiers ? [requirement.specifiers] : undefined,
              pypiOnly,
            },
        manifestUri,
        "requirements"
      )
    );
  }
  return entries;
}

function joinContinuations(lines: readonly string[]): { text: string; line: number }[] {
  const joined: { text: string; line: number }[] = [];
  let pending: { text: string; line: number } | undefined;
  lines.forEach((text, line) => {
    const current = pending ? { text: pending.text + text, line: pending.line } : { text, line };
    // pip ends a continuation at a comment line rather than joining into it
    if (current.text.endsWith("\\") && !/^\s*#/.test(text)) {
      pending = { text: current.text.slice(0, -1), line: current.line };
    } else {
      pending = undefined;
      joined.push(current);
    }
  });
  if (pending) joined.push(pending);
  return joined;
}

function configuresCustomIndex(line: string): boolean {
  const match = /^\s*(?:-i|--index-url|--extra-index-url)(?:\s*=\s*|\s+)(\S+)/.exec(line);
  return match !== null && !isPypiIndexUrl(match[1]);
}

/** A path, URL or archive given in place of a requirement */
function looksLikeLocation(content: string): boolean {
  return (
    /^[.~/\\]/.test(content) ||
    /^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(content) ||
    /\.(?:whl|zip|tar\.gz|tgz|tar\.bz2|tar\.xz)$/i.test(content.split(/[\s;]/)[0])
  );
}
