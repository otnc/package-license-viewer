import { record } from "../../net";
import { normalizeRepositoryUrl } from "../repository";

/** What both an installed `METADATA` file and PyPI's JSON API say about one release */
export interface PackageMetadata {
  /** The project's own spelling of its name */
  readonly name: string;
  readonly version: string;
  readonly license?: string;
  readonly homepage?: string;
  readonly repository?: string;
  /** `Requires-Python`, e.g. `>=3.9` */
  readonly pythonVersion?: string;
}

/**
 * Trove license classifiers whose SPDX identifier is certain, keyed by what follows `License :: `
 * (the list in trove-classifiers 2026.9.21.13). Left out are the ones that do not say which
 * version or variant they mean — `BSD License`, `Apache Software License`, a GPL without "or
 * later", … — which are shown by name instead of being guessed.
 */
const CLASSIFIER_SPDX: Readonly<Record<string, string>> = {
  "CC0 1.0 Universal (CC0 1.0) Public Domain Dedication": "CC0-1.0",
  "CeCILL-B Free Software License Agreement (CECILL-B)": "CECILL-B",
  "CeCILL-C Free Software License Agreement (CECILL-C)": "CECILL-C",
  "OSI Approved :: Blue Oak Model License (BlueOak-1.0.0)": "BlueOak-1.0.0",
  "OSI Approved :: Boost Software License 1.0 (BSL-1.0)": "BSL-1.0",
  "OSI Approved :: CEA CNRS Inria Logiciel Libre License, version 2.1 (CeCILL-2.1)": "CECILL-2.1",
  "OSI Approved :: CMU License (MIT-CMU)": "MIT-CMU",
  "OSI Approved :: Common Development and Distribution License 1.0 (CDDL-1.0)": "CDDL-1.0",
  "OSI Approved :: Eclipse Public License 1.0 (EPL-1.0)": "EPL-1.0",
  "OSI Approved :: Eclipse Public License 2.0 (EPL-2.0)": "EPL-2.0",
  "OSI Approved :: Educational Community License, Version 2.0 (ECL-2.0)": "ECL-2.0",
  "OSI Approved :: European Union Public Licence 1.0 (EUPL 1.0)": "EUPL-1.0",
  "OSI Approved :: European Union Public Licence 1.1 (EUPL 1.1)": "EUPL-1.1",
  "OSI Approved :: European Union Public Licence 1.2 (EUPL 1.2)": "EUPL-1.2",
  "OSI Approved :: GNU Affero General Public License v3 or later (AGPLv3+)": "AGPL-3.0-or-later",
  "OSI Approved :: GNU General Public License v2 or later (GPLv2+)": "GPL-2.0-or-later",
  "OSI Approved :: GNU General Public License v3 or later (GPLv3+)": "GPL-3.0-or-later",
  "OSI Approved :: GNU Lesser General Public License v2 or later (LGPLv2+)": "LGPL-2.0-or-later",
  "OSI Approved :: GNU Lesser General Public License v3 or later (LGPLv3+)": "LGPL-3.0-or-later",
  "OSI Approved :: Historical Permission Notice and Disclaimer (HPND)": "HPND",
  "OSI Approved :: ISC License (ISCL)": "ISC",
  "OSI Approved :: MIT License": "MIT",
  "OSI Approved :: MIT No Attribution License (MIT-0)": "MIT-0",
  "OSI Approved :: MirOS License (MirOS)": "MirOS",
  "OSI Approved :: Mozilla Public License 1.0 (MPL)": "MPL-1.0",
  "OSI Approved :: Mozilla Public License 1.1 (MPL 1.1)": "MPL-1.1",
  "OSI Approved :: Mozilla Public License 2.0 (MPL 2.0)": "MPL-2.0",
  "OSI Approved :: Mulan Permissive Software License v2 (MulanPSL-2.0)": "MulanPSL-2.0",
  "OSI Approved :: NASA Open Source Agreement v1.3 (NASA-1.3)": "NASA-1.3",
  "OSI Approved :: Open Software License 3.0 (OSL-3.0)": "OSL-3.0",
  "OSI Approved :: PostgreSQL License": "PostgreSQL",
  "OSI Approved :: Python License (CNRI Python License)": "CNRI-Python",
  "OSI Approved :: SIL Open Font License 1.1 (OFL-1.1)": "OFL-1.1",
  "OSI Approved :: The Unlicense (Unlicense)": "Unlicense",
  "OSI Approved :: Universal Permissive License (UPL)": "UPL-1.0",
  "OSI Approved :: University of Illinois/NCSA Open Source License": "NCSA",
  "OSI Approved :: Vovida Software License 1.0": "VSL-1.0",
  "OSI Approved :: Zero-Clause BSD (0BSD)": "0BSD",
};

/** Classifiers that say something about licensing in general, not which license applies */
const NON_LICENSE_CLASSIFIERS = new Set(["OSI Approved", "DFSG approved"]);

/** A free-text `License` longer than this is taken to be license text rather than a name */
const MAX_LICENSE_NAME_LENGTH = 80;

/**
 * One license string for a release, from the three places Python metadata keeps it, in order:
 * 1. `License-Expression` (PEP 639), already an SPDX expression
 * 2. license classifiers, when every one of them maps to an SPDX identifier
 * 3. the free-text `License` field, when it is a short single line (it is often the whole text)
 * 4. the classifiers by name, so an ambiguous one such as `BSD License` is still shown
 *
 * Several classifiers are joined with `OR`: a project tags every license it may be used under,
 * and nothing says all of them apply at once.
 */
export function licenseFromFields(fields: {
  readonly expression?: string;
  readonly license?: string;
  readonly classifiers: readonly string[];
}): string | undefined {
  const expression = fields.expression?.trim();
  if (expression) return expression;
  const classifiers = fields.classifiers
    .map((classifier) => /^License\s*::\s*(.+)$/.exec(classifier.trim())?.[1].trim())
    .filter((name): name is string => name !== undefined && !NON_LICENSE_CLASSIFIERS.has(name));
  if (classifiers.length > 0 && classifiers.every((name) => name in CLASSIFIER_SPDX)) {
    return joinAlternatives(classifiers.map((name) => CLASSIFIER_SPDX[name]));
  }
  const text = fields.license?.trim();
  if (
    text &&
    !text.includes("\n") &&
    text.length <= MAX_LICENSE_NAME_LENGTH &&
    !/^(?:unknown|none|n\/a)$/i.test(text)
  ) {
    return text;
  }
  if (classifiers.length === 0) return undefined;
  return joinAlternatives(
    classifiers.map((name) => CLASSIFIER_SPDX[name] ?? name.split("::").pop()!.trim())
  );
}

function joinAlternatives(licenses: readonly string[]): string {
  return [...new Set(licenses)].join(" OR ");
}

/**
 * Pick the homepage and the source repository out of `Home-page` and the `Project-URL` labels,
 * which PyPI compares lowercased with punctuation and spaces removed (PEP 753). A homepage on a
 * code host doubles as the repository, so the hover can label it as one.
 */
export function projectLinks(
  homePage: string | undefined,
  urls: readonly (readonly [label: string, url: string])[]
): { homepage?: string; repository?: string } {
  const byLabel = new Map<string, string>();
  for (const [label, url] of urls) {
    const key = label.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!byLabel.has(key)) byLabel.set(key, url.trim());
  }
  const homepage = homePage?.trim() || byLabel.get("homepage") || byLabel.get("home");
  const declared = ["source", "sourcecode", "repository", "code", "github", "git"]
    .map((label) => byLabel.get(label))
    .find((url) => url !== undefined);
  const repository =
    normalizeRepositoryUrl(declared) ??
    (homepage &&
    /^https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|codeberg\.org)\/[^/]+\/[^/]+\/?$/i.test(
      homepage
    )
      ? normalizeRepositoryUrl(homepage)
      : undefined);
  return {
    ...(homepage && /^https?:\/\//i.test(homepage) ? { homepage } : {}),
    ...(repository ? { repository } : {}),
  };
}

/**
 * Read the header block of a core metadata file (`*.dist-info/METADATA`): RFC 822 style
 * `Name: value` lines, a line starting with whitespace continuing the previous one, ending at the
 * first blank line, where the long description starts. `undefined` without `Name` and `Version`.
 */
export function parseCoreMetadata(text: string): PackageMetadata | undefined {
  const headers: [string, string][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line === "") break;
    if (/^[ \t]/.test(line) && headers.length > 0) {
      headers[headers.length - 1][1] += `\n${line.trim()}`;
      continue;
    }
    const colon = line.indexOf(":");
    if (colon > 0) headers.push([line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()]);
  }
  const first = (name: string) => headers.find(([key]) => key === name)?.[1];
  const all = (name: string) => headers.filter(([key]) => key === name).map(([, value]) => value);
  const name = first("name");
  const version = first("version");
  if (!name || !version) return undefined;
  const license = licenseFromFields({
    expression: first("license-expression"),
    license: first("license"),
    classifiers: all("classifier"),
  });
  const links = projectLinks(
    first("home-page"),
    all("project-url").flatMap((value) => {
      const comma = value.indexOf(",");
      return comma === -1
        ? []
        : [[value.slice(0, comma).trim(), value.slice(comma + 1).trim()] as const];
    })
  );
  const pythonVersion = first("requires-python")?.trim();
  return {
    name,
    version,
    ...(license ? { license } : {}),
    ...links,
    ...(pythonVersion ? { pythonVersion } : {}),
  };
}

/** The `info` object of PyPI's `/pypi/<name>/<version>/json`, decoded the same way */
export function decodePypiInfo(info: unknown): PackageMetadata | undefined {
  if (!record(info) || typeof info.name !== "string" || typeof info.version !== "string") {
    return undefined;
  }
  const text = (value: unknown) => (typeof value === "string" ? value : undefined);
  const license = licenseFromFields({
    expression: text(info.license_expression),
    license: text(info.license),
    classifiers: Array.isArray(info.classifiers)
      ? info.classifiers.filter((value): value is string => typeof value === "string")
      : [],
  });
  const links = projectLinks(
    text(info.home_page),
    record(info.project_urls)
      ? Object.entries(info.project_urls).flatMap(([label, url]) =>
          typeof url === "string" ? [[label, url] as const] : []
        )
      : []
  );
  const pythonVersion = text(info.requires_python)?.trim();
  return {
    name: info.name,
    version: info.version,
    ...(license ? { license } : {}),
    ...links,
    ...(pythonVersion ? { pythonVersion } : {}),
  };
}
