import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { LicenseCache } from "../src/cache";
import { getConfig, invalidateConfigCache } from "../src/config";
import { buildHover, formatAnnotationSegments } from "../src/format";
import { manifestKindOf, PypiLicenseProvider } from "../src/providers/pypi";
import type { PypiEntry } from "../src/providers/pypi/entry";
import { parseLock, selectLocked, type LockFormat } from "../src/providers/pypi/lockfile";
import { licenseFromFields, parseCoreMetadata } from "../src/providers/pypi/metadata";
import { parsePipfile } from "../src/providers/pypi/pipfile";
import { parsePoetryConstraint } from "../src/providers/pypi/poetry";
import { parsePyproject } from "../src/providers/pypi/pyproject";
import { normalizeName, parseRequirement } from "../src/providers/pypi/requirement";
import { parseRequirementsTxt } from "../src/providers/pypi/requirements";
import {
  ANY_VERSION,
  compareVersions,
  formatVersion,
  parseSpecifierSet,
  parseVersion,
  selectVersion,
  setContains,
} from "../src/providers/pypi/spec";
import { fakeDocument, fakeHost } from "./support/fakeHost";
import { setSettings } from "./support/vscodeStub";

const noCancel = {
  isCancellationRequested: false,
  onCancellationRequested: (_listener: (e: unknown) => unknown) => ({ dispose() {} }),
};
const makeCache = () => new LicenseCache({ get() {}, keys: () => [], async update() {} });

afterEach(() => {
  setSettings({});
  invalidateConfigCache();
});

const fixtures = join(__dirname, "..", "..", "..", "test", "fixtures", "lockfiles");
const fixture = (file: string) => readFileSync(join(fixtures, file), "utf8");
const rows = (file: string) =>
  fixture(file)
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.split("\t"));

// --- spec.ts ----------------------------------------------------------------

test("versions normalize like packaging's Version", () => {
  for (const [input, expected] of rows("pypi-versions.tsv")) {
    const version = parseVersion(input);
    expect(version ? formatVersion(version) : "invalid", input).toBe(expected);
  }
});

test("versions order like packaging's Version", () => {
  for (const [a, b, expected] of rows("pypi-compare.tsv")) {
    expect(Math.sign(compareVersions(parseVersion(a)!, parseVersion(b)!)), `${a} vs ${b}`).toBe(
      Number(expected)
    );
  }
});

test("specifier sets match like packaging's SpecifierSet.contains(prereleases=True)", () => {
  for (const [spec, input, expected] of rows("pypi-specifiers.tsv")) {
    const specifiers = parseSpecifierSet(spec);
    if (expected === "invalid-specifier") {
      expect(specifiers, spec).toBeUndefined();
      continue;
    }
    expect(specifiers, spec).toBeDefined();
    const version = parseVersion(input);
    if (expected === "invalid-version") {
      expect(version, input).toBeUndefined();
      continue;
    }
    expect(setContains(specifiers!, version!), `${input} in ${spec}`).toBe(expected === "true");
  }
});

test("selection follows packaging's pre-release policy", () => {
  for (const [spec, list, expected] of rows("pypi-select.tsv")) {
    const candidates = list.split(",").map((text) => ({ text, version: parseVersion(text)! }));
    const selected = selectVersion([parseSpecifierSet(spec)!], candidates);
    expect(selected?.text ?? "none", `${spec} over ${list}`).toBe(expected);
  }
});

// --- poetry.ts --------------------------------------------------------------

test("Poetry constraints translate to the PEP 440 sets Poetry documents", () => {
  const cases: [string, string[]][] = [
    ["^1.2.3", [">=1.2.3,<2.0.0"]],
    ["^1.2", [">=1.2,<2.0.0"]],
    ["^1", [">=1,<2.0.0"]],
    ["^0.2.3", [">=0.2.3,<0.3.0"]],
    ["^0.0.3", [">=0.0.3,<0.0.4"]],
    ["^0.0", [">=0.0,<0.1.0"]],
    ["^0", [">=0,<1.0.0"]],
    ["~1.2.3", [">=1.2.3,<1.3.0"]],
    ["~1.2", [">=1.2,<1.3.0"]],
    ["~1", [">=1,<2.0.0"]],
    ["~=1.2", ["~=1.2"]],
    ["1.2.3", ["==1.2.3"]],
    ["1.2.*", ["==1.2.*"]],
    ["=1.2", ["==1.2"]],
    [">=1.2,<2", [">=1.2,<2"]],
    [">= 1.2 < 2", [">=1.2,<2"]],
    ["^1.0 || ^2.0", [">=1.0,<2.0.0", ">=2.0,<3.0.0"]],
  ];
  for (const [poetry, pep440] of cases) {
    expect(parsePoetryConstraint(poetry), poetry).toEqual(
      pep440.map((set) => parseSpecifierSet(set))
    );
  }
  expect(parsePoetryConstraint("*")).toEqual(ANY_VERSION);
  expect(parsePoetryConstraint("")).toEqual(ANY_VERSION);
  expect(parsePoetryConstraint("^abc")).toBeUndefined();
  expect(parsePoetryConstraint(">=1.0 ||")).toBeUndefined();
});

// --- requirement.ts ---------------------------------------------------------

test("PEP 508 requirements: extras and markers are dropped, URLs are direct", () => {
  expect(
    parseRequirement('requests[socks, security] >= 2.31, < 3 ; python_version < "3.13"')
  ).toEqual({
    kind: "index",
    name: "requests",
    spec: ">= 2.31, < 3",
    specifiers: parseSpecifierSet(">=2.31,<3"),
  });
  expect(parseRequirement("Django (>=4.2)")).toMatchObject({ name: "Django", spec: ">=4.2" });
  expect(parseRequirement("six")).toEqual({ kind: "index", name: "six", spec: "", specifiers: [] });
  expect(parseRequirement("pkg @ git+https://example.com/pkg.git ; os_name == 'nt'")).toEqual({
    kind: "direct",
    name: "pkg",
    spec: "git+https://example.com/pkg.git",
  });
  expect(parseRequirement("broken >= ")).toMatchObject({ kind: "index", specifiers: undefined });
  expect(parseRequirement("-e .")).toEqual({ kind: "invalid" });
  expect(normalizeName("Typing_Extensions")).toBe("typing-extensions");
  expect(normalizeName("zope.interface")).toBe("zope-interface");
  expect(normalizeName("A--B__c")).toBe("a-b-c");
});

// --- manifests --------------------------------------------------------------

const summary = (entries: PypiEntry[]) =>
  entries.map((entry) => {
    const { declaration } = entry;
    return [
      entry.name,
      entry.section,
      entry.line,
      declaration.kind === "direct" ? "direct" : declaration.pypiOnly ? "pypi" : "custom-index",
    ];
  });

test("pyproject.toml: every dependency table, with the line of each declaration", () => {
  const text = [
    "[build-system]", // 0
    'requires = ["hatchling>=1.20"]',
    "",
    "[project]",
    'name = "demo"',
    "dependencies = [", // 5
    '  "requests>=2.31",',
    '  "mylib",',
    '  "pinned @ https://example.com/pinned-1.0.tar.gz",',
    "]",
    "", // 10
    "[project.optional-dependencies]",
    'socks = ["PySocks"]',
    "",
    "[dependency-groups]",
    'dev = ["pytest>=8", { include-group = "lint" }]', // 15
    'lint = ["ruff"]',
    "",
    "[tool.uv.sources]",
    'mylib = { path = "../mylib", editable = true }',
    "", // 20
    "[tool.poetry.dependencies]",
    'python = "^3.10"',
    'httpx = "^0.27"',
    'attrs = { version = ">=23", extras = ["tests"] }',
    'internal = { git = "https://example.com/internal.git" }', // 25
    "",
    "[tool.poetry.group.test.dependencies]",
    "hypothesis = [",
    '  { version = "^6.0", python = ">=3.10" },',
    '  { version = "^5.0", python = "<3.10" },', // 30
    "]",
    "",
    "[tool.pdm.dev-dependencies]",
    'docs = ["mkdocs>=1.5", "-e file:///${PROJECT_ROOT}/sub#egg=sub"]',
  ].join("\n");
  const entries = parsePyproject(text, "/repo/pyproject.toml");
  expect(summary(entries)).toEqual([
    ["requests", "project.dependencies", 6, "pypi"],
    ["mylib", "project.dependencies", 7, "direct"],
    ["pinned", "project.dependencies", 8, "direct"],
    ["PySocks", "project.optional-dependencies.socks", 12, "pypi"],
    ["pytest", "dependency-groups.dev", 15, "pypi"],
    ["ruff", "dependency-groups.lint", 16, "pypi"],
    ["mkdocs", "tool.pdm.dev-dependencies.docs", 34, "pypi"],
    ["hatchling", "build-system.requires", 1, "pypi"],
    ["httpx", "tool.poetry.dependencies", 23, "pypi"],
    ["attrs", "tool.poetry.dependencies", 24, "pypi"],
    ["internal", "tool.poetry.dependencies", 25, "direct"],
    ["hypothesis", "tool.poetry.group.test.dependencies", 28, "pypi"],
  ]);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));
  expect(byName.get("httpx")!.declaration).toMatchObject({
    constraint: parsePoetryConstraint("^0.27"),
  });
  expect(byName.get("attrs")!.spec).toBe(">=23");
  expect(byName.get("hypothesis")!.spec).toBe("^6.0 || ^5.0");
  expect(byName.get("hypothesis")!.declaration).toMatchObject({
    constraint: [...parsePoetryConstraint("^6.0")!, ...parsePoetryConstraint("^5.0")!],
  });
  // Invalid TOML yields nothing rather than a partial list
  expect(parsePyproject(text + "\n[project", "/repo/pyproject.toml")).toEqual([]);
});

test("pyproject.toml: custom indexes keep names away from PyPI unless explicit", () => {
  const uv = (index: string, sources = "") =>
    summary(
      parsePyproject(
        ["[project]", 'dependencies = ["torch", "six"]', "[[tool.uv.index]]", index, sources].join(
          "\n"
        ),
        "/repo/pyproject.toml"
      )
    ).map(([name, , , where]) => `${name}:${where}`);
  // A shared private index may serve any package
  expect(uv('name = "corp"\nurl = "https://pypi.corp.example/simple"')).toEqual([
    "torch:custom-index",
    "six:custom-index",
  ]);
  // An explicit one serves only the packages tied to it
  expect(
    uv(
      'name = "pytorch"\nurl = "https://download.pytorch.org/whl/cpu"\nexplicit = true',
      '[tool.uv.sources]\ntorch = { index = "pytorch" }'
    )
  ).toEqual(["torch:custom-index", "six:pypi"]);
  // Naming PyPI itself changes nothing
  expect(uv('name = "pypi"\nurl = "https://pypi.org/simple/"')).toEqual(["torch:pypi", "six:pypi"]);

  const poetry = (source: string) =>
    summary(
      parsePyproject(
        [
          "[tool.poetry.dependencies]",
          'six = "*"',
          'corp = { version = "*", source = "corp" }',
          "[[tool.poetry.source]]",
          'name = "corp"',
          'url = "https://pypi.corp.example/simple"',
          source,
        ].join("\n"),
        "/repo/pyproject.toml"
      )
    ).map(([name, , , where]) => `${name}:${where}`);
  expect(poetry('priority = "explicit"')).toEqual(["six:pypi", "corp:custom-index"]);
  expect(poetry('priority = "primary"')).toEqual(["six:custom-index", "corp:custom-index"]);
});

test("requirements.txt: continuations, comments, options and per-line flags", () => {
  const text = [
    "# pinned by pip-compile", // 0
    "requests==2.32.3 \\",
    "    --hash=sha256:abc \\",
    "    --hash=sha256:def",
    "six>=1.16  # trailing comment",
    "-r base.txt", // 5
    "-e ./local",
    "--only-binary :all:",
    "./wheels/thing-1.0-py3-none-any.whl",
    "https://example.com/pkg-1.0.tar.gz",
    'tomli>=1.1 ; python_version < "3.11"', // 10
    "direct @ https://example.com/direct-1.0.tar.gz",
    "",
    "not a requirement !!",
  ].join("\n");
  const entries = parseRequirementsTxt(text, "/repo/requirements.txt");
  expect(summary(entries)).toEqual([
    ["requests", "requirements", 1, "pypi"],
    ["six", "requirements", 4, "pypi"],
    ["tomli", "requirements", 10, "pypi"],
    ["direct", "requirements", 11, "direct"],
  ]);
  expect(entries[0].spec).toBe("==2.32.3");
  expect(
    summary(parseRequirementsTxt("six\n--extra-index-url https://pypi.corp.example/simple", "/r"))
  ).toEqual([["six", "requirements", 0, "custom-index"]]);
  expect(summary(parseRequirementsTxt("-i https://pypi.org/simple\nsix", "/r"))).toEqual([
    ["six", "requirements", 1, "pypi"],
  ]);
});

test("Pipfile: every package category, tables, VCS entries and per-package indexes", () => {
  const text = [
    "[[source]]", // 0
    'url = "https://pypi.org/simple"',
    'name = "pypi"',
    "",
    "[[source]]",
    'url = "https://pypi.corp.example/simple"', // 5
    'name = "corp"',
    "",
    "[packages]",
    'six = ">=1.16"',
    'packaging = {version = ">=24", extras = ["x"]}', // 10
    'corp-lib = {version = "*", index = "corp"}',
    'vcs = {git = "https://example.com/vcs.git", ref = "main"}',
    "",
    "[dev-packages]",
    'iniconfig = "*"', // 15
    "",
    "[docs]",
    'mkdocs = "==1.6.0"',
    "",
    "[requires]", // 20
    'python_version = "3.12"',
  ].join("\n");
  const entries = parsePipfile(text, "/repo/Pipfile");
  expect(summary(entries)).toEqual([
    ["six", "packages", 9, "pypi"],
    ["packaging", "packages", 10, "pypi"],
    ["corp-lib", "packages", 11, "custom-index"],
    ["vcs", "packages", 12, "direct"],
    ["iniconfig", "dev-packages", 15, "pypi"],
    ["mkdocs", "docs", 18, "pypi"],
  ]);
  expect(entries[4].declaration).toMatchObject({ constraint: ANY_VERSION });
  // Pipenv takes packages without an index from the first source
  const corpFirst = [
    "[[source]]",
    'url = "https://pypi.corp.example/simple"',
    'name = "corp"',
    "[packages]",
    'six = "*"',
  ].join("\n");
  expect(summary(parsePipfile(corpFirst, "/r"))).toEqual([["six", "packages", 4, "custom-index"]]);
});

test("which paths are Python manifests", () => {
  for (const path of [
    "/repo/pyproject.toml",
    "/repo/Pipfile",
    "/repo/requirements.txt",
    "/repo/requirements-dev.txt",
    "/repo/dev-requirements.txt",
    "/repo/requirements.in",
    "/repo/requirements/base.txt",
  ]) {
    expect(manifestKindOf(path), path).toBeDefined();
  }
  for (const path of [
    "/repo/Pipfile.lock",
    "/repo/constraints.txt",
    "/repo/notes.txt",
    "/repo/Cargo.toml",
    "/repo/.venv/Lib/site-packages/pkg/requirements.txt",
  ]) {
    expect(manifestKindOf(path), path).toBeUndefined();
  }
});

// --- lockfile.ts ------------------------------------------------------------

const lockOf = (format: LockFormat) => parseLock(format, fixture(`pypi.${format}`));
const set = (text: string) => [parseSpecifierSet(text)!];

test("real lockfiles pin the versions their tools resolved", () => {
  for (const format of [
    "uv.lock",
    "poetry.lock",
    "pdm.lock",
    "pylock.toml",
    "Pipfile.lock",
  ] as const) {
    const lock = lockOf(format);
    expect(lock, format).toBeDefined();
    expect(selectLocked(lock, "six", set(">=1.16"))?.version, format).toBe("1.17.0");
  }
  // uv resolved iniconfig and packaging twice, once per Python version range
  const uv = lockOf("uv.lock");
  expect(uv!.get("iniconfig")!.map((locked) => locked.version)).toEqual(["2.1.0", "2.3.1"]);
  expect(selectLocked(uv, "iniconfig", ANY_VERSION)).toBeUndefined();
  expect(selectLocked(uv, "iniconfig", set(">=2.2"))).toEqual({
    version: "2.3.1",
    fromPypi: true,
  });
  expect(selectLocked(uv, "six", set("<1.0"))).toBeUndefined();
  // An unreadable constraint still accepts a single pin
  expect(selectLocked(uv, "six", undefined)?.version).toBe("1.17.0");
  // Only some formats say where a package came from
  expect(lockOf("pdm.lock")!.get("six")).toEqual([{ version: "1.17.0", fromPypi: false }]);
  expect(lockOf("poetry.lock")!.get("six")).toEqual([{ version: "1.17.0", fromPypi: true }]);
  expect(lockOf("Pipfile.lock")!.get("iniconfig")).toEqual([{ version: "2.3.1", fromPypi: true }]);
  expect(parseLock("uv.lock", "not = [toml")).toBeUndefined();
  expect(parseLock("Pipfile.lock", "{}")).toBeUndefined();
});

test("lockfiles leave out packages that did not come from PyPI", () => {
  const uv = parseLock(
    "uv.lock",
    [
      "[[package]]",
      'name = "corp"',
      'version = "1.0"',
      'source = { registry = "https://pypi.corp.example/simple" }',
      "[[package]]",
      'name = "vcs"',
      'version = "0.1"',
      'source = { git = "https://example.com/vcs.git" }',
    ].join("\n")
  );
  expect([...uv!.keys()]).toEqual([]);
  const poetry = parseLock(
    "poetry.lock",
    [
      "[[package]]",
      'name = "corp"',
      'version = "1.0"',
      "[package.source]",
      'type = "legacy"',
      'url = "https://pypi.corp.example/simple"',
      'reference = "corp"',
    ].join("\n")
  );
  expect([...poetry!.keys()]).toEqual([]);
  const pipenv = parseLock(
    "Pipfile.lock",
    JSON.stringify({
      _meta: {
        sources: [
          { name: "pypi", url: "https://pypi.org/simple" },
          { name: "corp", url: "https://pypi.corp.example/simple" },
        ],
      },
      default: {
        corp: { version: "==1.0", index: "corp" },
        vcs: { git: "https://example.com/vcs.git", ref: "abc" },
        Six: { version: "==1.17.0" },
      },
    })
  );
  expect([...pipenv!.entries()]).toEqual([["six", [{ version: "1.17.0", fromPypi: true }]]]);
});

// --- metadata.ts ------------------------------------------------------------

test("installed METADATA in its three license styles", () => {
  const read = (name: string) => parseCoreMetadata(fixture(`pypi-metadata/${name}.METADATA`));
  expect(read("six-1.17.0")).toEqual({
    name: "six",
    version: "1.17.0",
    license: "MIT",
    homepage: "https://github.com/benjaminp/six",
    repository: "https://github.com/benjaminp/six",
    pythonVersion: ">=2.7, !=3.0.*, !=3.1.*, !=3.2.*",
  });
  expect(read("packaging-26.4")).toEqual({
    name: "packaging",
    version: "26.4",
    license: "Apache-2.0 OR BSD-2-Clause",
    repository: "https://github.com/pypa/packaging",
    pythonVersion: ">=3.10",
  });
  expect(read("iniconfig-2.3.1")).toMatchObject({ license: "MIT", pythonVersion: ">=3.10" });
  expect(parseCoreMetadata("Name: x\n\nVersion: 1.0")).toBeUndefined();
});

test("license fields: expression, certain classifiers, a short name, then classifier names", () => {
  const apache = "License :: OSI Approved :: Apache Software License";
  const bsd = "License :: OSI Approved :: BSD License";
  const mit = "License :: OSI Approved :: MIT License";
  const isc = "License :: OSI Approved :: ISC License (ISCL)";
  expect(licenseFromFields({ expression: "MIT", license: "BSD", classifiers: [bsd] })).toBe("MIT");
  expect(licenseFromFields({ classifiers: [mit, isc, "License :: OSI Approved"] })).toBe(
    "MIT OR ISC"
  );
  // requests 2.32.3: an ambiguous classifier, and a precise free-text name
  expect(licenseFromFields({ license: "Apache-2.0", classifiers: [apache] })).toBe("Apache-2.0");
  expect(
    licenseFromFields({ license: "Copyright (c) 2024\nAll rights reserved", classifiers: [bsd] })
  ).toBe("BSD License");
  expect(licenseFromFields({ license: "UNKNOWN", classifiers: [bsd, mit] })).toBe(
    "BSD License OR MIT"
  );
  expect(licenseFromFields({ license: "x".repeat(81), classifiers: [] })).toBeUndefined();
  expect(licenseFromFields({ license: "BSD-3-Clause", classifiers: [] })).toBe("BSD-3-Clause");
  expect(licenseFromFields({ classifiers: [] })).toBeUndefined();
});

// --- pythonVersion display --------------------------------------------------

test("pythonVersion is appended like phpVersion and shown in the hover", () => {
  const entry = { name: "six", spec: ">=1.16", section: "project.dependencies", line: 0 };
  const info = {
    source: "local" as const,
    license: "MIT",
    version: "1.17.0",
    pythonVersion: ">=3.9",
  };
  expect(formatAnnotationSegments(getConfig(), entry, info)?.after).toContain("(Python: >=3.9)");
  expect(buildHover(entry, info)?.value).toContain("Python: `>=3.9`");
  setSettings({ "packageLicenseViewer.showPythonVersion": false });
  invalidateConfigCache();
  expect(formatAnnotationSegments(getConfig(), entry, info)?.after ?? "").not.toContain("Python");
  setSettings({ "packageLicenseViewer.format": "${license} py ${pythonVersion}" });
  invalidateConfigCache();
  expect(formatAnnotationSegments(getConfig(), entry, info)?.after).toBe(" py >=3.9");
});

// --- the provider -----------------------------------------------------------

/** Replace `fetch` with a recorder answering `https://pypi.org/pypi/<path>/json` from `answers` */
function mountPypi(answers: Record<string, Record<string, unknown>>) {
  const calls: string[] = [];
  const originalFetch = global.fetch;
  global.fetch = (async (url: string) => {
    calls.push(url);
    const path = /^https:\/\/pypi\.org\/pypi\/(.+)\/json$/.exec(url)?.[1];
    const answer = path === undefined ? undefined : answers[decodeURIComponent(path)];
    if (answer === undefined) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => answer };
  }) as unknown as typeof fetch;
  return { calls, restore: () => (global.fetch = originalFetch) };
}

/** A `/pypi/…/json` body shaped like PyPI's: every `info` field present, most of them null */
const pypiInfo = (name: string, version: string, fields: Record<string, unknown> = {}) => ({
  info: {
    name,
    version,
    license: null,
    license_expression: null,
    classifiers: [],
    home_page: null,
    project_urls: null,
    requires_python: null,
    ...fields,
  },
});
const release = (yanked = false) => [{ filename: "x.whl", yanked }];

async function resolveAll(
  provider: PypiLicenseProvider,
  document: ReturnType<typeof fakeDocument>
) {
  const entries = provider.parse(document);
  const resolved = [];
  for (const entry of entries) resolved.push(await provider.resolve(entry, document, noCancel));
  return { entries, resolved };
}

test("resolution prefers the virtual environment, then a lockfile, then PyPI", async () => {
  const files = new Map([
    ["/repo/.venv/pyvenv.cfg", "version_info = 3.14\n"],
    [
      "/repo/.venv/Lib/site-packages/six-1.17.0.dist-info/METADATA",
      fixture("pypi-metadata/six-1.17.0.METADATA"),
    ],
    ["/repo/uv.lock", fixture("pypi.uv.lock")],
  ]);
  const { calls, restore } = mountPypi({
    "iniconfig/2.3.1": pypiInfo("iniconfig", "2.3.1", { license_expression: "MIT" }),
    requests: {
      ...pypiInfo("requests", "2.32.3", {
        license: "Apache-2.0",
        classifiers: ["License :: OSI Approved :: Apache Software License"],
        requires_python: ">=3.8",
        home_page: "https://requests.readthedocs.io",
        project_urls: { Source: "https://github.com/psf/requests" },
      }),
      releases: {
        "2.31.0": release(),
        "2.32.0": release(),
        "2.32.4": release(true),
        "2.32.3": release(),
        "3.0.0rc1": release(),
        "3.0.0": [],
      },
    },
  });
  const cache = makeCache();
  try {
    const provider = new PypiLicenseProvider(cache, fakeHost(files));
    const document = fakeDocument(
      [
        "[project]",
        'dependencies = ["six>=1.16", "requests>=2.31"]',
        "[dependency-groups]",
        'dev = ["iniconfig>=2.2"]',
      ].join("\n"),
      "/repo/pyproject.toml"
    );
    const { entries, resolved } = await resolveAll(provider, document);
    expect({ ...resolved[0] }).toEqual({
      source: "local",
      via: "installed package (`.venv`)",
      license: "MIT",
      version: "1.17.0",
      homepage: "https://github.com/benjaminp/six",
      repository: "https://github.com/benjaminp/six",
      pythonVersion: ">=2.7, !=3.0.*, !=3.1.*, !=3.2.*",
      packagePageUrl: "https://pypi.org/project/six/1.17.0/",
    });
    // The newest final, non-yanked release, answered by the list's own `info` without a second request
    expect({ ...resolved[1] }).toEqual({
      source: "registry",
      via: "pypi.org",
      license: "Apache-2.0",
      version: "2.32.3",
      homepage: "https://requests.readthedocs.io",
      repository: "https://github.com/psf/requests",
      pythonVersion: ">=3.8",
      packagePageUrl: "https://pypi.org/project/requests/2.32.3/",
    });
    expect(resolved[2]).toMatchObject({
      source: "lockfile",
      via: "uv.lock + PyPI",
      license: "MIT",
      version: "2.3.1",
    });
    expect(calls).toEqual([
      "https://pypi.org/pypi/requests/json",
      "https://pypi.org/pypi/iniconfig/2.3.1/json",
    ]);
    expect(buildHover(entries[1], resolved[1])!.value).toContain(
      "**[`requests@2.32.3`](https://pypi.org/project/requests/2.32.3/)**"
    );
    // Both answers are cached
    calls.length = 0;
    await resolveAll(provider, document);
    expect(calls).toEqual([]);
  } finally {
    restore();
    cache.dispose();
  }
});

test("a POSIX environment at a workspace root, and an install the manifest no longer accepts", async () => {
  const files = new Map([
    ["/ws/.venv/pyvenv.cfg", "version = 3.12.3\n"],
    [
      "/ws/.venv/lib/python3.12/site-packages/six-1.17.0.dist-info/METADATA",
      fixture("pypi-metadata/six-1.17.0.METADATA"),
    ],
    [
      "/ws/.venv/lib/python3.12/site-packages/packaging-26.4.dist-info/METADATA",
      fixture("pypi-metadata/packaging-26.4.METADATA"),
    ],
  ]);
  const { calls, restore } = mountPypi({
    "packaging/24.2": pypiInfo("packaging", "24.2", { license: "Apache-2.0 OR BSD-2-Clause" }),
  });
  const cache = makeCache();
  try {
    const provider = new PypiLicenseProvider(cache, fakeHost(files));
    const document = fakeDocument(
      "six>=1.16\npackaging==24.2\n",
      "/ws/packages/app/requirements.txt"
    );
    const { resolved } = await resolveAll(provider, document);
    expect(resolved[0]).toMatchObject({ source: "local", license: "MIT", version: "1.17.0" });
    // 26.4 is installed but the file pins 24.2, which is asked for directly, without a release list
    expect(resolved[1]).toMatchObject({ source: "registry", version: "24.2" });
    expect(calls).toEqual(["https://pypi.org/pypi/packaging/24.2/json"]);
  } finally {
    restore();
    cache.dispose();
  }
});

test("custom indexes, direct references and disabled lookups never reach the network", async () => {
  const files = new Map([
    ["/repo/.venv/pyvenv.cfg", ""],
    [
      "/repo/.venv/Lib/site-packages/vcs_pkg-0.1.dist-info/METADATA",
      "Metadata-Version: 2.4\nName: vcs-pkg\nVersion: 0.1\nLicense-Expression: BSD-3-Clause\n",
    ],
    ["/repo/.venv/Lib/site-packages/vcs_pkg-0.1.dist-info/direct_url.json", "{}"],
  ]);
  const { calls, restore } = mountPypi({});
  const cache = makeCache();
  try {
    const provider = new PypiLicenseProvider(cache, fakeHost(files));
    const requirements = fakeDocument(
      [
        "--extra-index-url https://pypi.corp.example/simple",
        "corp-lib>=1.0",
        "vcs-pkg @ git+https://example.com/vcs.git",
        "missing @ git+https://example.com/missing.git",
      ].join("\n"),
      "/repo/requirements.txt"
    );
    const { resolved } = await resolveAll(provider, requirements);
    expect(resolved[0]).toEqual({
      source: "skipped",
      detail: "a custom package index is configured, so the name is not sent to PyPI",
    });
    // Installed from git: the license is read from disk, and there is no PyPI page to link
    expect(resolved[1]).toMatchObject({ source: "local", license: "BSD-3-Clause", version: "0.1" });
    expect(resolved[1].packagePageUrl).toBeUndefined();
    expect(resolved[2]).toEqual({ source: "skipped", detail: "direct URL reference" });

    setSettings({ "packageLicenseViewer.pypi.useRegistry": false });
    const offline = await resolveAll(
      provider,
      fakeDocument("six>=1.16", "/repo/requirements-dev.txt")
    );
    expect(offline.resolved[0]).toEqual({
      source: "unknown",
      detail: "registry disabled and no cached PyPI versions",
    });
    expect(calls).toEqual([]);
  } finally {
    restore();
    cache.dispose();
  }
});

test("a lock that records PyPI lets a name out even when a custom index is configured", async () => {
  const files = new Map([["/repo/Pipfile.lock", fixture("pypi.Pipfile.lock")]]);
  const { calls, restore } = mountPypi({
    "six/1.17.0": pypiInfo("six", "1.17.0", { license: "MIT" }),
  });
  const cache = makeCache();
  try {
    const provider = new PypiLicenseProvider(cache, fakeHost(files));
    const document = fakeDocument(
      [
        "[[source]]",
        'url = "https://pypi.corp.example/simple"',
        'name = "corp"',
        "[packages]",
        'six = ">=1.16"',
        'corp-lib = "*"',
      ].join("\n"),
      "/repo/Pipfile"
    );
    const { resolved } = await resolveAll(provider, document);
    expect(resolved[0]).toMatchObject({
      source: "lockfile",
      via: "Pipfile.lock + PyPI",
      license: "MIT",
    });
    expect(resolved[1]).toMatchObject({ source: "skipped" });
    expect(calls).toEqual(["https://pypi.org/pypi/six/1.17.0/json"]);

    setSettings({ "packageLicenseViewer.pypi.useLockfiles": false });
    calls.length = 0;
    const unlocked = await resolveAll(provider, document);
    expect(unlocked.resolved[0]).toMatchObject({ source: "skipped" });
    expect(calls).toEqual([]);
  } finally {
    restore();
    cache.dispose();
  }
});

test("no matching release, a missing package and an unreadable constraint", async () => {
  const { restore } = mountPypi({
    old: { ...pypiInfo("old", "1.0"), releases: { "1.0": release(), "2.0a1": release() } },
  });
  const cache = makeCache();
  try {
    const provider = new PypiLicenseProvider(cache, fakeHost());
    const document = fakeDocument("old>=3\nghost>=1\nweird>=x.y", "/repo/requirements.txt");
    const { resolved } = await resolveAll(provider, document);
    expect(resolved).toEqual([
      { source: "unknown", detail: "no PyPI release satisfies the constraint" },
      { source: "unknown", detail: "package not found on PyPI" },
      { source: "unknown", detail: "unsupported version constraint" },
    ]);
  } finally {
    restore();
    cache.dispose();
  }
});

test("cache keys keep manifests and declarations apart", () => {
  const cache = makeCache();
  const provider = new PypiLicenseProvider(cache, fakeHost());
  const [a] = provider.parse(fakeDocument("six>=1.16", "/a/requirements.txt"));
  const [b] = provider.parse(fakeDocument("six>=1.16", "/b/requirements.txt"));
  const [c] = provider.parse(fakeDocument("six>=1.17", "/a/requirements.txt"));
  expect(new Set([provider.cacheKey(a), provider.cacheKey(b), provider.cacheKey(c)]).size).toBe(3);
  cache.dispose();
});
