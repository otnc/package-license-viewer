import { afterEach, expect, test } from "vitest";
import { LicenseCache } from "../src/cache";
import { buildHover } from "../src/format";
import { EmelaLicenseProvider } from "../src/providers/emela";
import {
  decodePomeManifest,
  isPrivatePome,
  parsePomeLock,
  pomeProxies,
} from "../src/providers/emela/local";
import { parsePomeManifest } from "../src/providers/emela/parse";
import {
  escapeSourcePath,
  githubLocation,
  isLicenseExpression,
  isPomeVersion,
  isSourcePath,
} from "../src/providers/emela/spec";
import { fakeDocument, fakeHost } from "./support/fakeHost";
import { setSettings } from "./support/vscodeStub";

const noCancel = {
  isCancellationRequested: false,
  onCancellationRequested: (_listener: (e: unknown) => unknown) => ({ dispose() {} }),
};
const makeCache = () => new LicenseCache({ get() {}, keys: () => [], async update() {} });

const ENV_KEYS = ["EMELA_POMEPROXY", "EMELA_POMEPRIVATE", "EMELA_POME_CACHE"] as const;
afterEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
  setSettings({});
});

// --- syntax -----------------------------------------------------------------

test("SPDX license expressions are checked for syntax only, as emela does", () => {
  for (const text of [
    "MIT",
    "MIT OR Apache-2.0",
    "Apache-2.0 AND MIT",
    "Apache-2.0 WITH LLVM-exception",
    "LicenseRef-Acme-Internal",
    "DocumentRef-spdx-tool-1.2:LicenseRef-MIT-Style-2",
    "GPL-2.0+",
    "GPL-2.0-or-later WITH Classpath-exception-2.0 OR MIT",
    "(MIT OR Apache-2.0) AND BSD-3-Clause",
    "((MIT))",
    "(MIT)AND(Apache-2.0)",
    "  MIT  ",
    "MIT\tOR\nApache-2.0",
    "No-Such-License-1.0",
  ]) {
    expect(isLicenseExpression(text), text).toBe(true);
  }
  for (const text of [
    "",
    "   ",
    "MIT/Apache-2.0",
    "MIT or Apache-2.0",
    "MIT OR",
    "AND MIT",
    "(MIT",
    "MIT)",
    "()",
    "(MIT OR Apache-2.0) WITH LLVM-exception",
    "MIT WITH",
    "MIT WITH AND",
    "LicenseRef-",
    "DocumentRef-x",
    "DocumentRef-:LicenseRef-x",
    "MIT++",
  ]) {
    expect(isLicenseExpression(text), text).toBe(false);
  }
});

test("source paths, versions and the case escaping follow the Pome rules", () => {
  expect(isSourcePath("github.com/emela-lang/quince")).toBe(true);
  expect(isSourcePath("github.com/Allianaab2m/nanoid-emela")).toBe(true);
  expect(isSourcePath("git.example.org/x")).toBe(true);
  expect(isSourcePath("github:emela-lang/quince")).toBe(false);
  expect(isSourcePath("quince")).toBe(false);
  expect(isSourcePath("GitHub.com/x/y")).toBe(false);

  expect(isPomeVersion("v0.3.2")).toBe(true);
  expect(isPomeVersion("v1.0.0-rc.1")).toBe(true);
  expect(isPomeVersion("0.3.2")).toBe(false);
  expect(isPomeVersion("v1.0.0+meta")).toBe(false);
  expect(isPomeVersion("v01.0.0")).toBe(false);

  expect(escapeSourcePath("github.com/Allianaab2m/nanoid-emela")).toBe(
    "github.com/!allianaab2m/nanoid-emela"
  );

  expect(githubLocation("github.com/emela-lang/quince")).toEqual({
    owner: "emela-lang",
    repo: "quince",
  });
  expect(githubLocation("github.com/acme/http/v2")).toEqual({ owner: "acme", repo: "http" });
  expect(githubLocation("github.com/emela-lang/x/platform-cloudflare/v2")).toEqual({
    owner: "emela-lang",
    repo: "x",
    directory: "platform-cloudflare",
  });
  expect(githubLocation("git.example.org/x/y")).toBeUndefined();
});

// --- Pome.toml, Pome.lock and the environment -------------------------------

test("Pome.toml dependencies are read from both tables, with [replace] left unresolved", () => {
  const text = [
    "[pome]",
    'name = "github.com/me/app"',
    'version = "0.1.0"',
    'emela = "0.29.0"',
    'license = "MIT"',
    "",
    "[dependencies]",
    '"github.com/emela-lang/quince" = "v0.7.1"',
    '"github.com/acme/http" = { version = "v1.4.0", module = "AcmeHttp" }',
    '"github.com/emela-lang/x" = "v0.2.0"',
    '"quince" = "v0.1.0"',
    '"github.com/emela-lang/bad" = "0.1.0"',
    "",
    "[dev-dependencies]",
    '"github.com/emela-lang/brix" = "v0.4.1"',
    "",
    "[replace]",
    '"github.com/emela-lang/x" = { path = "../x" }',
  ].join("\n");

  expect(
    parsePomeManifest(text, "file:///repo/Pome.toml").map((entry) => [
      entry.name,
      entry.spec,
      entry.section,
      entry.line,
      entry.declaration,
    ])
  ).toEqual([
    [
      "github.com/emela-lang/quince",
      "v0.7.1",
      "dependencies",
      7,
      { kind: "pome", path: "github.com/emela-lang/quince", version: "v0.7.1" },
    ],
    [
      "github.com/acme/http",
      "v1.4.0",
      "dependencies",
      8,
      { kind: "pome", path: "github.com/acme/http", version: "v1.4.0" },
    ],
    [
      "github.com/emela-lang/x",
      "v0.2.0",
      "dependencies",
      9,
      { kind: "skipped", reason: "replaced by a local directory (`[replace]`)" },
    ],
    ["quince", "v0.1.0", "dependencies", 10, { kind: "unknown", reason: "invalid source path" }],
    [
      "github.com/emela-lang/bad",
      "0.1.0",
      "dependencies",
      11,
      { kind: "unknown", reason: "missing or invalid version" },
    ],
    [
      "github.com/emela-lang/brix",
      "v0.4.1",
      "dev-dependencies",
      14,
      { kind: "pome", path: "github.com/emela-lang/brix", version: "v0.4.1" },
    ],
  ]);
  expect(parsePomeManifest("[dependencies\n", "file:///repo/Pome.toml")).toEqual([]);
});

test("[pome].license is read only when it is a valid expression", () => {
  expect(decodePomeManifest('[pome]\nname = "a.b/c"\nlicense = "MIT OR Apache-2.0"\n')).toEqual({
    name: "a.b/c",
    version: undefined,
    license: "MIT OR Apache-2.0",
  });
  expect(decodePomeManifest('[pome]\nlicense = "  MIT\\tAND  ISC "\n')?.license).toBe(
    "MIT AND ISC"
  );
  expect(decodePomeManifest('[pome]\nname = "a.b/c"\n')).toEqual({
    name: "a.b/c",
    version: undefined,
    license: undefined,
  });
  expect(decodePomeManifest('[pome]\nlicense = "MIT/Apache"\n')).toMatchObject({
    license: undefined,
    invalidLicense: true,
  });
  expect(decodePomeManifest("[pome]\nlicense = 1\n")).toMatchObject({ invalidLicense: true });
  expect(decodePomeManifest('[pome]\nemela = "0.29"\n')?.emelaVersion).toBe(">= 0.29");
  expect(decodePomeManifest('[pome]\nemela = "latest"\n')?.emelaVersion).toBeUndefined();
  expect(decodePomeManifest("[dependencies]\n")).toBeUndefined();
  expect(decodePomeManifest("not toml [")).toBeUndefined();
});

test("Pome.lock pins one version per source path", () => {
  const lock = parsePomeLock(
    [
      "# Written by `emela pome`. Do not edit.",
      "version = 1",
      "",
      "[[pome]]",
      'path = "github.com/emela-lang/quince"',
      'version = "v0.7.1"',
      'commit = "0123456789abcdef0123456789abcdef01234567"',
      'hash = "h1:x"',
      'manifest = "h1:y"',
      "",
      "[[pome]]",
      'path = "github.com/emela-lang/brix"',
      'version = "v0.4.1"',
      "dev = true",
      "",
      "[[pome]]",
      'path = "github.com/emela-lang/odd"',
      'version = "latest"',
    ].join("\n")
  );
  expect([...lock]).toEqual([
    ["github.com/emela-lang/quince", "v0.7.1"],
    ["github.com/emela-lang/brix", "v0.4.1"],
  ]);
  expect(parsePomeLock("version = 1\n").size).toBe(0);
});

test("EMELA_POMEPROXY and EMELA_POMEPRIVATE are read the way emela reads them", () => {
  expect(pomeProxies({})).toEqual(["https://pomes.emela.dev"]);
  expect(pomeProxies({ EMELA_POMEPROXY: "off" })).toEqual([]);
  expect(pomeProxies({ EMELA_POMEPROXY: " direct " })).toEqual([]);
  expect(pomeProxies({ EMELA_POMEPROXY: "https://a.example/, direct,http://b.example" })).toEqual([
    "https://a.example",
    "http://b.example",
  ]);
  // `emela` rejects these lists as a whole, `off` included when it is not the only entry
  expect(pomeProxies({ EMELA_POMEPROXY: "off,https://p.example" })).toEqual([]);
  expect(pomeProxies({ EMELA_POMEPROXY: "https://p.example,off" })).toEqual([]);
  expect(pomeProxies({ EMELA_POMEPROXY: "https://p.example,ftp://x" })).toEqual([]);
  expect(pomeProxies({ EMELA_POMEPROXY: "https://p.example,," })).toEqual(["https://p.example"]);

  const env = { EMELA_POMEPRIVATE: "github.com/acme/, git.corp.example" };
  expect(isPrivatePome("github.com/acme", env)).toBe(true);
  expect(isPrivatePome("github.com/acme/x", env)).toBe(true);
  expect(isPrivatePome("github.com/acmex/x", env)).toBe(false);
  expect(isPrivatePome("git.corp.example/a/b", env)).toBe(true);
  expect(isPrivatePome("github.com/acme/x", {})).toBe(false);
});

// --- the provider -----------------------------------------------------------

const CACHE = "/pome-cache";

/** A fake filesystem plus a recorder of every proxy request, answering `Pome.toml` texts by URL */
function mount(files: Map<string, string>, answers: Record<string, string | number> = {}) {
  const host = fakeHost(files);
  const calls: string[] = [];
  const originalFetch = global.fetch;
  global.fetch = (async (url: string) => {
    calls.push(url);
    const answer = answers[url];
    if (answer === undefined) return { ok: false, status: 404, text: async () => "" };
    if (typeof answer === "number") return { ok: false, status: answer, text: async () => "" };
    return { ok: true, status: 200, text: async () => answer };
  }) as unknown as typeof fetch;
  return { host, calls, restore: () => (global.fetch = originalFetch) };
}

const manifest = (name: string, version: string, license?: string) =>
  `[pome]\nname = "${name}"\nversion = "${version}"\nemela = "0.29.0"\n` +
  (license === undefined ? "" : `license = "${license}"\n`);

test("Pome.lock picks the version, the cache answers first and the proxy after it", async () => {
  process.env.EMELA_POME_CACHE = CACHE;
  const files = new Map([
    [
      "/repo/Pome.lock",
      [
        "version = 1",
        "[[pome]]",
        'path = "github.com/emela-lang/quince"',
        'version = "v0.7.1"',
        "[[pome]]",
        'path = "github.com/Allianaab2m/nanoid-emela"',
        'version = "v0.1.0"',
      ].join("\n"),
    ],
    [
      `${CACHE}/download/github.com/emela-lang/quince/@v/v0.7.1.toml`,
      manifest("github.com/emela-lang/quince", "0.7.1", "MIT"),
    ],
    // Only the extracted copy, not the download/ one
    [
      `${CACHE}/github.com/!allianaab2m/nanoid-emela@v0.1.0/Pome.toml`,
      manifest("github.com/Allianaab2m/nanoid-emela", "0.1.0", "Apache-2.0"),
    ],
  ]);
  const { host, calls, restore } = mount(files, {
    "https://pomes.emela.dev/github.com/emela-lang/brix/@v/v0.4.1.toml": manifest(
      "github.com/emela-lang/brix",
      "0.4.1",
      "MIT OR Apache-2.0"
    ),
    "https://pomes.emela.dev/github.com/emela-lang/x/platform-cloudflare/@v/v0.1.0.toml": manifest(
      "github.com/emela-lang/x/platform-cloudflare",
      "0.1.0"
    ),
  });
  const cache = makeCache();
  const provider = new EmelaLicenseProvider(cache, host);
  const document = fakeDocument(
    [
      "[dependencies]",
      '"github.com/emela-lang/quince" = "v0.6.0"',
      '"github.com/Allianaab2m/nanoid-emela" = "v0.1.0"',
      '"github.com/emela-lang/x/platform-cloudflare" = "v0.1.0"',
      "[dev-dependencies]",
      '"github.com/emela-lang/brix" = "v0.4.1"',
      '"github.com/emela-lang/missing" = "v1.0.0"',
    ].join("\n"),
    "/repo/Pome.toml"
  );
  const entries = provider.parse(document);
  const resolved = [];
  for (const entry of entries) resolved.push(await provider.resolve(entry, document, noCancel));

  expect({ ...resolved[0] }).toEqual({
    source: "local",
    via: "`Pome.lock` + Pome cache",
    license: "MIT",
    version: "v0.7.1",
    repository: "https://github.com/emela-lang/quince",
    packagePageUrl: "https://pkgs.emela.dev/github.com/emela-lang/quince",
    detail: undefined,
    emelaVersion: ">= 0.29.0",
  });
  expect(resolved[1]).toMatchObject({ source: "local", license: "Apache-2.0", version: "v0.1.0" });
  expect(resolved[2]).toMatchObject({
    source: "registry",
    via: "minimum in `Pome.toml` + Pome proxy",
    license: undefined,
    version: "v0.1.0",
    repository:
      "https://github.com/emela-lang/x/tree/platform-cloudflare/v0.1.0/platform-cloudflare",
    detail: "this Pome declares no license",
  });
  expect(resolved[3]).toMatchObject({ source: "registry", license: "MIT OR Apache-2.0" });
  expect(resolved[4]).toMatchObject({
    source: "unknown",
    version: "v1.0.0",
    detail: "the Pome proxy has no record of this version",
  });
  expect(calls).toEqual([
    "https://pomes.emela.dev/github.com/emela-lang/x/platform-cloudflare/@v/v0.1.0.toml",
    "https://pomes.emela.dev/github.com/emela-lang/brix/@v/v0.4.1.toml",
    "https://pomes.emela.dev/github.com/emela-lang/missing/@v/v1.0.0.toml",
  ]);

  const hover = buildHover(entries[0], resolved[0])!.value;
  expect(hover).toContain("Emela: `>= 0.29.0`");
  expect(hover).toContain(
    "[`github.com/emela-lang/quince@v0.7.1`](https://pkgs.emela.dev/github.com/emela-lang/quince)"
  );

  // A found answer is cached, a miss is not
  calls.length = 0;
  await provider.resolve(entries[3], document, noCancel);
  await provider.resolve(entries[4], document, noCancel);
  expect(calls).toEqual(["https://pomes.emela.dev/github.com/emela-lang/missing/@v/v1.0.0.toml"]);
  restore();
  cache.dispose();
});

test("manifests with different Pome.lock files do not share a cache key", async () => {
  process.env.EMELA_POME_CACHE = CACHE;
  const name = "github.com/emela-lang/quince";
  const lock = (version: string) =>
    `version = 1\n[[pome]]\npath = "${name}"\nversion = "${version}"\n`;
  const { host, restore } = mount(
    new Map([
      ["/a/Pome.lock", lock("v1.0.0")],
      ["/b/Pome.lock", lock("v2.0.0")],
      [`${CACHE}/download/${name}/@v/v1.0.0.toml`, manifest(name, "1.0.0", "MIT")],
      [`${CACHE}/download/${name}/@v/v2.0.0.toml`, manifest(name, "2.0.0", "Apache-2.0")],
    ])
  );
  const cache = makeCache();
  const provider = new EmelaLicenseProvider(cache, host);
  const text = `[dependencies]\n"${name}" = "v1.0.0"\n`;
  const a = fakeDocument(text, "/a/Pome.toml");
  const b = fakeDocument(text, "/b/Pome.toml");
  const [entryA] = provider.parse(a);
  const [entryB] = provider.parse(b);

  expect(await provider.resolve(entryA, a, noCancel)).toMatchObject({ license: "MIT" });
  expect(await provider.resolve(entryB, b, noCancel)).toMatchObject({ license: "Apache-2.0" });
  expect(provider.cacheKey(entryA)).not.toBe(provider.cacheKey(entryB));
  expect(provider.cacheKey(entryA)).toBe(provider.cacheKey(provider.parse(a)[0]));
  restore();
  cache.dispose();
});

test("only the source path is case-escaped, not the version", async () => {
  process.env.EMELA_POME_CACHE = CACHE;
  const { host, calls, restore } = mount(
    new Map([
      [
        `${CACHE}/download/github.com/!acme/cached/@v/v1.0.0-RC1.toml`,
        manifest("github.com/Acme/cached", "1.0.0-RC1", "MIT"),
      ],
    ])
  );
  const cache = makeCache();
  const provider = new EmelaLicenseProvider(cache, host);
  const document = fakeDocument(
    [
      "[dependencies]",
      '"github.com/Acme/cached" = "v1.0.0-RC1"',
      '"github.com/Acme/remote" = "v1.0.0-RC1"',
    ].join("\n"),
    "/repo/Pome.toml"
  );
  const [cached, remote] = provider.parse(document);
  expect(await provider.resolve(cached, document, noCancel)).toMatchObject({ license: "MIT" });
  await provider.resolve(remote, document, noCancel);
  expect(calls).toEqual(["https://pomes.emela.dev/github.com/!acme/remote/@v/v1.0.0-RC1.toml"]);
  restore();
  cache.dispose();
});

test("proxies are tried in order past 404 and 410, and private Pomes never leave the machine", async () => {
  process.env.EMELA_POME_CACHE = CACHE;
  process.env.EMELA_POMEPROXY = "https://a.example,https://b.example/,https://c.example,direct";
  process.env.EMELA_POMEPRIVATE = "github.com/acme";
  const { host, calls, restore } = mount(new Map(), {
    "https://a.example/github.com/emela-lang/quince/@v/v0.7.1.toml": 410,
    "https://c.example/github.com/emela-lang/quince/@v/v0.7.1.toml": manifest(
      "github.com/emela-lang/quince",
      "0.7.1",
      "MIT"
    ),
    "https://a.example/github.com/emela-lang/broken/@v/v0.1.0.toml": 500,
    "https://a.example/github.com/emela-lang/bad/@v/v0.1.0.toml": manifest(
      "github.com/emela-lang/bad",
      "0.1.0",
      "MIT/Apache"
    ),
  });
  const cache = makeCache();
  const provider = new EmelaLicenseProvider(cache, host);
  const document = fakeDocument(
    [
      "[dependencies]",
      '"github.com/emela-lang/quince" = "v0.7.1"',
      '"github.com/acme/secret" = "v1.0.0"',
      '"github.com/emela-lang/broken" = "v0.1.0"',
      '"github.com/emela-lang/bad" = "v0.1.0"',
    ].join("\n"),
    "/repo/Pome.toml"
  );
  const entries = provider.parse(document);
  const resolved = [];
  for (const entry of entries) resolved.push(await provider.resolve(entry, document, noCancel));

  expect(resolved[0]).toMatchObject({ source: "registry", license: "MIT" });
  expect(resolved[1]).toEqual({
    source: "skipped",
    version: "v1.0.0",
    detail: "private Pome (`EMELA_POMEPRIVATE`)",
  });
  expect(resolved[2]).toMatchObject({ source: "unknown" });
  expect(resolved[2].detail).toMatch(/^Pome proxy lookup failed: .*HTTP 500/);
  expect(resolved[3]).toMatchObject({
    source: "registry",
    license: undefined,
    detail: "`[pome].license` is not a valid SPDX expression",
  });
  expect(calls).toEqual([
    "https://a.example/github.com/emela-lang/quince/@v/v0.7.1.toml",
    "https://b.example/github.com/emela-lang/quince/@v/v0.7.1.toml",
    "https://c.example/github.com/emela-lang/quince/@v/v0.7.1.toml",
    "https://a.example/github.com/emela-lang/broken/@v/v0.1.0.toml",
    "https://a.example/github.com/emela-lang/bad/@v/v0.1.0.toml",
  ]);
  restore();
  cache.dispose();
});

test("a private Pome already in the cache still resolves, without a pkgs.emela.dev link", async () => {
  process.env.EMELA_POME_CACHE = CACHE;
  process.env.EMELA_POMEPRIVATE = "github.com/acme";
  const { host, calls, restore } = mount(
    new Map([
      [
        `${CACHE}/download/github.com/acme/secret/@v/v1.0.0.toml`,
        manifest("github.com/acme/secret", "1.0.0", "LicenseRef-Acme"),
      ],
    ])
  );
  const cache = makeCache();
  const provider = new EmelaLicenseProvider(cache, host);
  const document = fakeDocument(
    '[dependencies]\n"github.com/acme/secret" = "v1.0.0"\n',
    "/repo/Pome.toml"
  );
  const [entry] = provider.parse(document);
  const info = await provider.resolve(entry, document, noCancel);
  expect(info).toMatchObject({ source: "local", license: "LicenseRef-Acme" });
  expect(info.packagePageUrl).toBeUndefined();
  expect(calls).toEqual([]);
  restore();
  cache.dispose();
});

test("emela.useRegistry = false stops proxy requests", async () => {
  process.env.EMELA_POME_CACHE = CACHE;
  setSettings({ "packageLicenseViewer.emela.useRegistry": false });
  const { host, calls, restore } = mount(new Map());
  const cache = makeCache();
  const provider = new EmelaLicenseProvider(cache, host);
  const document = fakeDocument(
    '[dependencies]\n"github.com/emela-lang/quince" = "v0.7.1"\n',
    "/repo/Pome.toml"
  );
  const [entry] = provider.parse(document);
  expect(await provider.resolve(entry, document, noCancel)).toMatchObject({
    source: "unknown",
    detail: "Pome proxy lookups are disabled",
  });
  expect(calls).toEqual([]);
  restore();
  cache.dispose();
});

test("only a project Pome.toml is recognized", () => {
  const provider = new EmelaLicenseProvider(makeCache(), fakeHost());
  expect(provider.supports(fakeDocument("", "/repo/Pome.toml"))).toBe(true);
  expect(provider.supports(fakeDocument("", "/repo/sub/Pome.toml"))).toBe(true);
  expect(provider.supports(fakeDocument("", "/repo/pome.toml"))).toBe(false);
  expect(provider.supports(fakeDocument("", "/repo/Cargo.toml"))).toBe(false);
  expect(
    provider.supports(
      fakeDocument("", "/home/u/.emela/pomes/github.com/emela-lang/quince@v0.7.1/Pome.toml")
    )
  ).toBe(false);
});
