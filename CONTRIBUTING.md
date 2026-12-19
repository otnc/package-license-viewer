# Contributing

**English** | [日本語](CONTRIBUTING.ja.md)

Thanks for looking at this. This file covers the architecture, adding a new ecosystem, running the project locally, and releasing. For what the extension actually does, see [README.md](README.md).

## Language

Code comments and documentation (README, this file, etc.) are in English, so the project stays approachable to anyone reading the source.

Commit messages, issues and pull requests may be written in either English or Japanese, whichever you're more comfortable with — don't let the language be a reason not to contribute.

Whichever language you write the rest of the subject in, keep the [Conventional Commits](https://www.conventionalcommits.org/) type prefix (`feat:`, `fix:`, `docs:`, `chore:`, …) in English — `CHANGELOG.md` is generated straight from it (see Changelog below), and the generator only recognizes the English type names.

## Architecture

Everything hangs off one interface, [`LicenseProvider`](packages/core/src/providers/types.ts). A provider turns a manifest into a list of dependencies (`parse`) and resolves each one to a license (`resolve`). Providers are registered in [`packages/core/src/providers/index.ts`](packages/core/src/providers/index.ts). That registration is the only change the shared code needs when you add one.

The VS Code extension, the LSP server, and the [CLI](docs/cli.md) use the same providers from `packages/core`.

Everything a provider doesn't have to worry about is shared:

- [`packages/vscode-extension/src/annotator.ts`](packages/vscode-extension/src/annotator.ts) — debouncing, cancellation, concurrency limits, flicker-free redrawing, decoration and hover rendering
- [`packages/core/src/cache.ts`](packages/core/src/cache.ts) — the two-level (in-memory + on-disk) cache with a TTL
- [`packages/core/src/net.ts`](packages/core/src/net.ts) — fetch with a timeout and cancellation, and a small concurrency limiter

The npm provider ([`packages/core/src/providers/npm/`](packages/core/src/providers/npm/)) resolves in three steps — `node_modules`, then the lockfile, then the registry — each in its own file ([`installed.ts`](packages/core/src/providers/npm/installed.ts), [`lockfile/`](packages/core/src/providers/npm/lockfile/), [`registry.ts`](packages/core/src/providers/npm/registry.ts)). The JSR provider ([`packages/core/src/providers/jsr/`](packages/core/src/providers/jsr/)) reuses the npm registry client for `npm:` specifiers and routes `@jsr/scope__name` npm-compatibility names back to JSR.

For exactly how each ecosystem resolves a license (npm/JSR precedence, package-manager layouts, Cargo's lookup path), see [docs/resolution-details.md](docs/resolution-details.md).

### Cargo implementation

Cargo's implementation lives in [`packages/core/src/providers/crates/`](packages/core/src/providers/crates/). `parse.ts` uses the position-aware MIT-licensed `toml-eslint-parser` 1.0.3. It is ESM-only, so the shared `tsconfig.base.json` uses `"module": "Node20"`, under which TypeScript allows `require()` of an ES module, and every shipped entry point is an esbuild bundle that contains the parser. Its `engines` field (Node `^20.19.0`) concerns loading ESM, not runtime APIs, so the bundle still runs on the Node 20.9 of VS Code 1.90; check that again, and keep the extension's minimum VS Code version, when changing this dependency. TOML 1.0 declarations use their first line, or the dependency table header, as the annotation position. Invalid TOML yields no entries. Cargo requirements are interpreted independently of npm ranges; the saved Rust `semver::VersionReq` oracle and generated Cargo.lock fixture are described in [`cargo-provenance.md`](test/fixtures/lockfiles/cargo-provenance.md).

`workspace.ts` and `lockfile.ts` only locate declarations and uniquely matching public versions. `client.ts` shares a send-start limiter (one request per second) across clients and uses `fetchJson` for HTTP. Its `/versions` request deliberately omits `per_page`: the [API implementation](https://github.com/rust-lang/crates.io/blob/main/src/controllers/krate/versions.rs) returns all versions in this mode. A response advertising another page is rejected instead of being treated as complete. The version records carry `license`, so candidate selection needs no request for each individual version. They also carry `rust_version`, surfaced as the release's MSRV next to the license (normalized to a `>=` range); the metadata cache keys are versioned (`v2`) because v1 records predate that field. Exact locked versions use the per-version endpoint, including yanked versions. Transient failures are never written to `LicenseCache`; HTTP 429 delays subsequent sends for at least one minute without automatic retries.

Keep manifest resolution keys separate from public version metadata keys. The former include the URI, alias, section, source, requirement and workspace context; the latter share exact public metadata across documents. `invalidate()` clears auxiliary reads and cancels pending Cargo requests. No Cargo command, archive reader, source cache, filesystem watcher or dependency graph belongs here.

### MoonBit implementation

MoonBit's implementation lives in [`packages/core/src/providers/moonbit/`](packages/core/src/providers/moonbit/). moon is replacing `moon.mod.json` with `moon.mod`, a small DSL, so both are parsed: [`dsl.ts`](packages/core/src/providers/moonbit/dsl.ts) is a tokenizer for the [published grammar](https://docs.moonbitlang.com/en/latest/toolchain/moon/module.html) that reads only what is needed (the strings in a top-level `import` block, a `key = "string"`, a `key = [ … ]`) and skips whatever it does not recognize, so a half-typed statement never blanks out the dependencies above it. [`parse.ts`](packages/core/src/providers/moonbit/parse.ts) lowers both formats to the same entries, splitting each `import` item on its **last** `@` the way `read_module_from_dsl` does in moon.

A declared version is an exact `semver::Version`, never a range: moon resolves with [minimal version selection](https://github.com/moonbitlang/moon/blob/main/crates/mooncake/src/resolver/mvs.rs). Nothing here interprets ranges, and nothing runs `moon`. Resolution is [`.mooncakes`](packages/core/src/providers/moonbit/installed.ts) → `moon.work` members → the [registry index](packages/core/src/providers/moonbit/registryIndex.ts) → [mooncakes.io](packages/core/src/providers/moonbit/client.ts); the first two answer from the manifest that `moon build` unpacked, which is the only source that knows where selection actually landed, and both are checked before a declared version is even looked at — a `moon.work` member's `@version` is ignored by moon whatever it says, so validating it first would misreport a member with an odd placeholder version as unresolvable instead of skipped.

The registry index is the clone `moon update` maintains in `$MOON_HOME/registry/index` (`~/.moon` by default), one JSON-lines file per module carrying every version **and its license** — which is why an installed toolchain resolves offline. Keep dropping a malformed line on its own rather than the whole file, as the crates.io client does for a bad version record.

mooncakes.io answers `/api/v0/modules/<user>/<module>@<version>` with that release's metadata and `…/<user>/<module>` with the newest one; only the exact-version answer is cached, since the newest release is by definition what changes. That route has **no form for a nested name** such as `moonbitlang/lex/runtime`, even though the index carries one — those resolve from disk only and must not be given a hover link that would fail to load. The registry publishes no rate limit, so sends are spaced out instead of filling `maxConcurrentRequests`, and an HTTP 429 stands down for a minute without retrying.

No `moon` invocation, archive download, `.mbt` parsing, package-level (`moon.pkg`) handling or dependency graph belongs here.

### Go implementation

Go's implementation lives in [`packages/core/src/providers/go/`](packages/core/src/providers/go/). [`parse.ts`](packages/core/src/providers/go/parse.ts) follows the lexical rules of `golang.org/x/mod/modfile` — one directive per line, `//` comments, `verb ( … )` blocks, quoted or raw strings — and reads only `require` and `replace`. `replace` is applied at parse time, an exact-version replacement winning over a wildcard one the way the go command picks; a directory target makes the requirement skipped, and a module target makes it resolve as that module.

A required version is exact: the go command uses minimal version selection, and since Go 1.17 the main module's `go.mod` lists every module the build needs at its selected version. Nothing interprets ranges, and nothing runs `go`.

Licenses come from [deps.dev](https://docs.deps.dev/api/v3/) (`GetVersion`), via [`client.ts`](packages/core/src/providers/go/client.ts): the module mirror serves no license metadata and pkg.go.dev has no API for it. Several entries in its `licenses` mean several license files in the module, so they are joined with `AND`; `non-standard` is dropped. Only found answers are cached — deps.dev may not have ingested a fresh release yet. The hover links to `https://pkg.go.dev/<module>@<version>` only after deps.dev has answered for that version, which is what shows the module is public.

[`env.ts`](packages/core/src/providers/go/env.ts) reads `GOPRIVATE`, `GONOPROXY` and `GONOSUMDB` from the process environment, then from the go env file (`$GOENV`, or `go/env` under `os.UserConfigDir()`), and matches them like `module.MatchPrefixPatterns`. A matching module is skipped before any request, so a private module's path never leaves the machine. Keep that check ahead of every network call. The one item deps.dev does not carry, a version's `go` directive, is read from that version's own `go.mod` on the module proxy; it is decoration only, and a failed read never changes the license result.

No `go` invocation, module cache or license-file reading, `go.sum`/`go.work` handling or dependency graph belongs here.

### Ruby implementation

Ruby's implementation lives in [`packages/core/src/providers/rubygems/`](packages/core/src/providers/rubygems/). [`parse.ts`](packages/core/src/providers/rubygems/parse.ts) tokenizes just enough Ruby for the two manifest forms — a Gemfile's `gem` calls and a gemspec's `add_dependency` family — and never executes anything. `git:`/`github:`/`path:` options and gems declared under a non-default `source` are skipped at parse time, so their names are never sent to rubygems.org. Version requirements are interpreted the way `Gem::Requirement` does, in [`spec.ts`](packages/core/src/providers/rubygems/spec.ts), independently of npm and Cargo ranges.

[`lockfile.ts`](packages/core/src/providers/rubygems/lockfile.ts) only locates declarations and uniquely matching public versions: just the `GEM` sections of Gemfile.lock whose remotes are public sources are indexed. [`client.ts`](packages/core/src/providers/rubygems/client.ts) reads `GET /api/v1/versions/<name>.json`, which carries every published version and its licenses in one response — the same shape as the crates.io client — so candidate selection needs no request per version. Platform builds of one release collapse to a single record. A gemspec's `licenses` list names every license the release is distributed under, so several entries are joined with `AND`. The same response carries each release's `ruby_version` (its `required_ruby_version`), shown next to the license the way npm shows `engines.node`; an unconstrained release reports `>= 0` and shows nothing.

No `ruby` or `bundle` invocation, installed-gem reading or dependency graph belongs here.

### Composer implementation

Composer's implementation lives in [`packages/core/src/providers/composer/`](packages/core/src/providers/composer/). [`parse.ts`](packages/core/src/providers/composer/parse.ts) reads `require` and `require-dev` from the jsonc-parser AST, lowercases names (`composer.lock`, `installed.json` and Packagist all key packages that way) and drops platform packages (`php`, `ext-*`, `lib-*`, `composer-*-api`), which constrain PHP itself rather than a package with a license. It also picks up `config.vendor-dir`, `minimum-stability`, `prefer-stable` and whether `repositories` disables Packagist.

Resolution runs vendor → lock → registry, like npm. [`installed.ts`](packages/core/src/providers/composer/installed.ts) reads `<vendor-dir>/composer/installed.json` (the Composer 2 object or the Composer 1 array; no parent-directory walk, since Composer never hoists), [`lockfile.ts`](packages/core/src/providers/composer/lockfile.ts) reads `composer.lock`, and [`client.ts`](packages/core/src/providers/composer/client.ts) asks Packagist's p2 endpoint. Both files on disk carry each package's `license`, so a hit there is an answer, not just a pinned version. [`metadata.ts`](packages/core/src/providers/composer/metadata.ts) decodes all three sources into one `PackageRecord` and owns the rules they share: a `license` array is disjunctive by Composer's definition, so it is joined with `OR` — the opposite of deps.dev's `AND` for Go; a record's `require.php` becomes `phpVersion`; and the hover title links to Packagist only when the record's `notification-url` is Packagist's (or it came from p2), so a `path`/`vcs` package never gets a link that 404s.

A vendored or locked version is reported only if it still satisfies the manifest's constraint, so a stale lock falls through to Packagist instead of lying. A `dev-*` branch satisfies through its aliases — the constraint's own `as` clause, the record's `extra.branch-alias`, or the lock's `aliases` — which is how Composer itself lets `^1.0` be met by `dev-main`. Branches never resolve from Packagist.

[`spec.ts`](packages/core/src/providers/composer/spec.ts) is a port of `composer/semver` (`VersionParser::normalize`, `parseConstraints`, `parseStability` and PHP's `version_compare`), independent of npm and Cargo ranges, tested against TSV oracles the real library generated; [`composer-provenance.md`](test/fixtures/lockfiles/composer-provenance.md) says how to regenerate them, and the oracle wins over any prose description. Candidate selection without a lock follows Composer's stability rules: an explicit `@flag` replaces `minimum-stability` for that package, a prerelease named in the constraint lowers it, and `prefer-stable` prefers a stable candidate over a higher unstable one. p2 responses are minified — each version lists only the keys that changed, and `"__unset"` removes one — and are expanded before anything reads them; the expanded list is cached, a miss is not. Requests go out in parallel under `maxConcurrentRequests`, since p2 files are static CDN JSON, but an HTTP 429 pauses every client for a minute without retrying.

No `composer` invocation, private repository (Private Packagist, Satis, `vcs`/`path` repositories), `COMPOSER_VENDOR_DIR` handling, `replace`/`provide` resolution or dependency graph belongs here.

### Python implementation

Python's implementation lives in [`packages/core/src/providers/pypi/`](packages/core/src/providers/pypi/). One provider (id `pypi`) reads three kinds of manifest: [`pyproject.ts`](packages/core/src/providers/pypi/pyproject.ts) reads `pyproject.toml` — PEP 621 `[project]` dependencies and optional dependencies, PEP 735 `[dependency-groups]`, `[build-system] requires`, uv's and PDM's dev dependencies, and Poetry's `[tool.poetry]` tables, whose `^`/`~` constraints [`poetry.ts`](packages/core/src/providers/pypi/poetry.ts) translates into PEP 440 the way poetry-core does; [`requirements.ts`](packages/core/src/providers/pypi/requirements.ts) reads `requirements*.txt`/`*.in` and files under a `requirements/` directory; and [`pipfile.ts`](packages/core/src/providers/pypi/pipfile.ts) reads Pipenv's `Pipfile`. Every string requirement goes through the PEP 508 parser in [`requirement.ts`](packages/core/src/providers/pypi/requirement.ts), which drops extras and environment markers, and names are compared in their PEP 503 normalized form, as PyPI, lockfiles and installed metadata all key them. A requirement that comes from a URL, path or VCS checkout (`name @ url`, a uv source, Poetry's `git`/`path`/`url`, a Pipfile's `git`/`path`/`file`) is direct: only an installed copy can answer for it.

Resolution runs `.venv` → lockfile → PyPI. [`installed.ts`](packages/core/src/providers/pypi/installed.ts) finds the nearest `.venv` or `venv` holding a `pyvenv.cfg`, in the manifest's directory or above it, lists `*.dist-info` directories in its `Lib/site-packages` (Windows) or `lib/python*/site-packages` (POSIX), and reads `METADATA`; this needs `FileSystemLike.readDirectory`, the only provider that lists a directory. [`lockfile.ts`](packages/core/src/providers/pypi/lockfile.ts) reads `uv.lock` (searched upward to the uv workspace root), `poetry.lock`, `pdm.lock` and `pylock.toml` for a `pyproject.toml`, and `Pipfile.lock` for a `Pipfile`; `requirements*.txt` has no lockfile of its own. An installed or locked version counts only while it satisfies the manifest's constraint, and a lockfile must pin exactly one satisfying version, or the entry falls through. Lockfiles hold no license, so a locked version still costs one PyPI request. Without a lock, [`client.ts`](packages/core/src/providers/pypi/client.ts) asks `https://pypi.org/pypi/<name>/<version>/json` directly for a lone `==` pin — PEP 592 lets a pin select a yanked release — and otherwise reads `https://pypi.org/pypi/<name>/json`, skips releases with no files and yanked ones, and picks the highest match under PEP 440's prerelease rules. That response's `info` describes the latest release and is cached as its metadata, so a range the latest release satisfies costs one request.

A custom index decides what may be sent to PyPI. When `pyproject.toml` configures one that is not `explicit` (uv's `[[tool.uv.index]]` or `index-url`, a Poetry source without `priority = "explicit"`, a PDM source), or a `requirements*.txt` sets `--index-url`/`--extra-index-url` elsewhere, or a Pipfile package's source is not PyPI, the entry is not `pypiOnly` and its name is never sent to PyPI unless a lockfile records PyPI as where that package came from. uv.lock, poetry.lock, Pipfile.lock and pylock.toml entries with `index` record a source; pdm.lock does not, so a pin from it is never evidence. The hover title links to `https://pypi.org/project/<name>/<version>/` only for a `pypiOnly` entry that was not installed from a URL or path (PEP 610 `direct_url.json`).

[`metadata.ts`](packages/core/src/providers/pypi/metadata.ts) decodes both a `METADATA` file and PyPI's `info` into one `PackageMetadata`. The license is the first of: PEP 639 `License-Expression`; license classifiers when every one maps to an SPDX identifier (the table comes from trove-classifiers, joined with `OR` because a project tags every license it may be used under); the free-text `License` field when it is a short single line; and finally the classifiers by name, so an ambiguous one such as `BSD License` is shown as written instead of guessed. `Requires-Python` becomes `pythonVersion`, shown like npm's `engines.node`.

[`spec.ts`](packages/core/src/providers/pypi/spec.ts) implements PEP 440 parsing, ordering, specifiers and candidate selection, independent of every other ecosystem's ranges, and is tested against TSV oracles that `packaging` generated; [`pypi-provenance.md`](test/fixtures/lockfiles/pypi-provenance.md) says how to regenerate them and the lock fixtures, and the oracle wins over any prose description. Nothing here runs Python, pip, uv or any other tool, reads environments outside the project (Poetry's and Pipenv's cache directories, conda, `$VIRTUAL_ENV`), or follows `-r`/`-c` includes in requirements files.

### Emela implementation

Emela's implementation lives in [`packages/core/src/providers/emela/`](packages/core/src/providers/emela/). [`parse.ts`](packages/core/src/providers/emela/parse.ts) reads `[dependencies]` and `[dev-dependencies]` of `Pome.toml` with the shared TOML reader, and leaves a Pome named in `[replace]` unresolved. [`local.ts`](packages/core/src/providers/emela/local.ts) reads `Pome.lock` beside the manifest for the version minimal version selection settled on, and the Pome cache (`$EMELA_POME_CACHE`, `~/.emela/pomes`) for that version's verified `Pome.toml`. [`client.ts`](packages/core/src/providers/emela/client.ts) reads the same file from the Pome proxy, trying `EMELA_POMEPROXY` in order past 404 and 410.

The license is `[pome].license`, the author's own declaration. [`spec.ts`](packages/core/src/providers/emela/spec.ts) checks it for SPDX expression syntax the same way `emela-pome` does (`crates/emela-pome/src/license.rs` in the compiler), and an invalid value counts as declaring none. `[pome].emela` becomes `emelaVersion`, shown like npm's `engines.node`. A Pome matching `EMELA_POMEPRIVATE` is never sent to a proxy; keep that check ahead of every network call.

Nothing here runs `emela` or git, follows `direct`, or verifies hashes against the sumdb.

## Adding another ecosystem

Implement `LicenseProvider`, register it, and add its activation events and settings.

```ts
export class ExampleLicenseProvider implements LicenseProvider {
  readonly id = "example";
  supports(document) { /* recognize the manifest */ }
  isEnabled() { return getSetting("example.enabled", true); }
  parse(document) { /* → DependencyEntry[] (name, spec, section, line) */ }
  cacheKey(entry) { /* include document/source context when resolution depends on it */ }
  async resolve(entry, document, token) { /* → LicenseInfo */ }
}
```

Register it in [`packages/core/src/providers/index.ts`](packages/core/src/providers/index.ts) and add the language to `activationEvents` in [`packages/vscode-extension/package.json`](packages/vscode-extension/package.json).

Also add a row to [`i18n/supported-languages.json`](i18n/supported-languages.json), which supplies the language/package-manager table in both READMEs, and remove the corresponding "planned" row if there's a tracking issue for it. Store shared cells once and use `{ "en": "…", "ja": "…" }` only for cells that differ by locale.

### Link the hover title to the package's registry page

Every provider is expected to make the hover title clickable, the same way npm and JSR do — don't ship one that leaves it as plain text. Set one of these two `LicenseInfo` fields from `resolve()`, whichever fits the registry's URL shape:

- `registryPackageName` — when the target really is `https://www.npmjs.com/package/<name>/v/<version>` (npm and npm-compatible aliases only; nothing else should set this).
- `packagePageUrl` — the exact URL for anything else, e.g. `https://crates.io/crates/<name>/<version>` or `https://pypi.org/project/<name>/<version>/`. This is what JSR uses.

`buildHover` in [`packages/core/src/format.ts`](packages/core/src/format.ts) picks whichever is set (`registryPackageName` wins if somehow both are) and wraps it around the `` `name@version` `` title automatically — do not build that link yourself. Two things matter when you set it:

- **Resolve aliases first.** The link must point at the actual registry package, not the local manifest key — see how the npm provider follows an `npm:` alias to its real target before setting `registryPackageName` (`packages/core/src/providers/npm/index.ts`).
- **Never link something that isn't really on that registry.** A `file:`/`git`/local-path dependency, or one you're not confident about, should leave both fields unset rather than link to a URL that might 404.

If the registry also exposes a genuine, separately-declared homepage, put that in `homepage` as usual — `buildHover` already drops the `Homepage` line when it would just repeat the title link (as it does for JSR, which has no separate homepage of its own).

Set `repository` the same way when the registry exposes the package's source repository: `buildHover` shows it beside the `Homepage` link, labelled `GitHub` (with the GitHub mark in front of the word) when the URL is on `github.com` and `Repository` otherwise. Normalize whatever the registry declares into a browsable `https:` URL first — npm's `repository` field alone has half a dozen shapes, and [`normalizeRepositoryUrl`](packages/core/src/providers/repository.ts) flattens them (Composer's `source` record goes through it too). Leave `repository` unset rather than guessing a URL from the package name.

## Documentation and i18n

`README.md`, `README.ja.md`, `CONTRIBUTING.md` and `CONTRIBUTING.ja.md` are generated by [Kiritan](https://github.com/otnc/kiritan) from the base sources in [`i18n/`](i18n/) — never hand-edit a generated file, it gets silently overwritten by the next build. Edit `i18n/README.base.md` or `i18n/CONTRIBUTING.base.md` instead, then run:

```sh
npm run docs:build   # regenerate every localized document
npm run docs:check   # verify nothing is left missing/stale
```

See [AGENTS.md](AGENTS.md) and the Kiritan skill installed at [`.agents/skills/kiritan`](.agents/skills/kiritan/SKILL.md) for the full directive syntax and CLI reference.

README tables use the project-specific `::docs-table{id=...}` directive. Their shared cells and translations live together in [`i18n/supported-languages.json`](i18n/supported-languages.json), [`i18n/editors.json`](i18n/editors.json), [`i18n/commands.json`](i18n/commands.json) and [`i18n/settings.json`](i18n/settings.json). Each table's `columns` keys determine its column order; use a string for shared cells and `{ "en": "…", "ja": "…" }` for translated cells. Cells can contain Markdown links and code spans.

Command rows are keyed by command ID, and setting rows by setting ID. Their titles, setting names, default values and row order come from [`packages/vscode-extension/package.json`](packages/vscode-extension/package.json); edit the descriptions in the table files. `docs:build` fails if a command or setting has no documentation entry or an entry refers to a removed ID. The `npm.sections` row uses `defaultSummary` with `%{count}` to describe the array default without repeating its length.

The renderer in [`i18n/readme-renderer.mjs`](i18n/readme-renderer.mjs) expands table directives during parsing. Ordinary prose stays in the base files, with each English section next to its Japanese counterpart. Keep identical code examples and other shared content outside locale blocks so they only need editing once.

## Agent skills

AI coding agents get extra instructions ("skills") from [`.agents/skills/`](.agents/skills/) via the [`skills` CLI](https://www.npmjs.com/package/skills) (`npx skills`). Only `.agents/skills/` and [`skills-lock.json`](skills-lock.json) are committed — that's the canonical copy. Every other location a given agent might look in (`.claude/skills/`, `agent/skills/`, …) is a generated symlink or copy and is gitignored; recreate them after cloning with:

```sh
npx skills experimental_install
```

To add a new skill:

```sh
npx skills add <owner>/<repo> --agent '*' -y
```

This clones the source, copies the canonical file into `.agents/skills/<name>/`, symlinks or copies it into whichever agent directories exist locally, and records the source and its hash in `skills-lock.json`. Only commit the `.agents/skills/` and `skills-lock.json` changes — leave the other generated agent directories untracked (see [`.gitignore`](.gitignore)).

## Development

```sh
npm install
npm run watch:vscode # esbuild in watch mode
# press F5 in VS Code to launch the Extension Development Host
```

Two launch configurations are contributed. **Run Extension** opens an empty Extension Development Host; **Run Extension (MoonBit sample)** opens [`test/fixtures/moonbit-workspace/`](test/fixtures/moonbit-workspace/) in it, which is a two-member `moon.work` holding one manifest of each format plus an unpacked `.mooncakes` module, so the annotations are visible the moment the host finishes loading. Either way, `File > Open Folder` in the host switches to a real project.

```sh
npm run format:check     # prettier --check .
npm run lint             # eslint .
npm run check-types      # tsc --noEmit
npm test                 # unit tests, against real lockfile fixtures
npm run test:integration # runs the extension inside a real VS Code
npm run package           # build a .vsix
```

The lockfiles in [`test/fixtures/lockfiles/`](test/fixtures/lockfiles/) were produced by really running `npm`, `pnpm`, `yarn` (classic and berry) and `bun` against the same manifest, so the parsers are tested against the real thing rather than hand-written samples.

`npm test` runs Vitest directly against TypeScript source — there is no compile step to run first for it. `packages/vscode-extension`'s suite additionally loads the bundled `dist/extension.js` when it exists, because bundling can break the extension on its own: a dependency whose entry point defers its `require()` calls to runtime resolves fine against source and then fails inside the extension host. Run `npm run compile` first to exercise that check instead of silently skipping it.

Cargo, MoonBit, Go and Composer each get their own integration workspace, with `Cargo.toml`, `moon.mod` and `go.mod` associated to plaintext so that dispatch cannot quietly come to depend on a language registration (`composer.json` stays JSON, which checks that the npm provider does not claim it). It checks automatic activation before opening a document or calling any extension command, then tests URI-based workspace/lockfile reads, cached metadata, Hover links, unsaved parsing and settings. Registry access is disabled in this fixture. To exercise the minimum host, set `PLV_VSCODE_VERSION=1.90.0` when running `npm run test:integration`; otherwise the current stable host is used.

Run `npm run format` before committing; CI enforces `format:check` and `lint`.

## Testing

Each test suite runs in the environment it exercises.

- **CLI smoke tests** run the built CLI as a separate process. Run `npm run compile:cli`, then `node --test packages/cli/test/cli.test.mjs`.

- **Unit tests** run with Vitest, one project per package (`vitest.config.ts` at the repo root wires the two together via `test.projects`). [`packages/core/test/*.test.ts`](packages/core/test/) imports provider/cache/format source directly — no compile step, no real `vscode` at all for most of it, since these tests exercise the `ProviderHost`/`FileSystemLike`/`UriLike` abstractions through an in-memory fake host ([`test/support/fakeHost.ts`](packages/core/test/support/fakeHost.ts)) rather than any editor. The handful of `config.ts`/`log.ts`/`format.ts` calls that still touch real `vscode` APIs as values (`workspace.getConfiguration`, `window.createOutputChannel`, `MarkdownString`) go through a small stub aliased in as `"vscode"` via `vitest.config.ts`'s `resolve.alias` ([`test/support/vscodeStub.ts`](packages/core/test/support/vscodeStub.ts)). [`packages/vscode-extension/test/unit/*.test.ts`](packages/vscode-extension/test/unit/) tests `Annotator` and `extension.ts` against a fuller `vscode` stub of its own (same aliasing approach, plus `Uri`/decorations/commands/etc.) and also loads the real bundled `dist/extension.js` when it exists, through a `Module._load` patch scoped to that one test file — bundling can break the extension on its own, and that require() is the only way to exercise the actual shipped output rather than source.

- **Integration tests** ([`packages/vscode-extension/test/integration/*.test.ts`](packages/vscode-extension/test/integration/)) run inside a real VS Code via `@vscode/test-cli`. They're compiled by that package's own `tsc` pass (`npm run build-tests`) rather than run through Vitest, since Vitest cannot run inside the real extension host process.

[`test/fixtures/`](test/fixtures/) contains shared lockfiles and sample workspaces produced by running npm, pnpm, Yarn, and Bun.

When adding a provider or changing resolution logic, add a unit test next to the existing ones in [`packages/core/test/`](packages/core/test/), following whichever of `npm.test.ts` (npm/JSR), `crates.test.ts` (Cargo), `moonbit.test.ts` (MoonBit) or `go.test.ts` (Go), `rubygems.test.ts` (Ruby), `composer.test.ts` (Composer), `pypi.test.ts` (Python) or `emela.test.ts` (Emela) matches your ecosystem's shape. Reach for an integration test only when the behavior genuinely needs a real VS Code host (activation, `vscode.workspace.fs`, real settings) — the suites build on the fixtures under [`test/fixtures/workspace/`](test/fixtures/workspace/), [`test/fixtures/cargo-workspace/`](test/fixtures/cargo-workspace/), [`test/fixtures/moonbit-workspace/`](test/fixtures/moonbit-workspace/), [`test/fixtures/go-workspace/`](test/fixtures/go-workspace/), [`test/fixtures/ruby-workspace/`](test/fixtures/ruby-workspace/) and [`test/fixtures/composer-workspace/`](test/fixtures/composer-workspace/).

## Releasing

[`.github/workflows/release.yml`](.github/workflows/release.yml) is run by hand from the Actions tab. Give it a version, either a bump keyword (`patch`, `minor`, `major`, `prerelease`) or an explicit version like `1.0.0`, and it does the rest:

1. type-check, unit tests, and the integration suite in a real VS Code
2. bump `package.json`, and update `CHANGELOG.md` from Conventional Commits since the last tag
3. regenerate `README.md`/`README.ja.md`/`CONTRIBUTING.md`/`CONTRIBUTING.ja.md` from `i18n/*.base.md` (`npm run docs:build`), so a release never ships with generated docs that drifted out of sync
4. build the `.vsix`
5. publish to the VS Code Marketplace
6. commit (including any documentation rebuilt in step 3), tag and push, then create the GitHub Release with the `.vsix` attached
7. publish the same `.vsix` to [Open VSX](https://open-vsx.org/) in a separate job

Each registry is skipped automatically when its token is absent, so the workflow is usable before you have tokens. Add them as repository secrets:

- `VSCE_PAT`: an Azure DevOps PAT with the Marketplace → Manage scope, from <https://marketplace.visualstudio.com/manage>
- `OVSX_PAT`: an Open VSX access token that can publish to the `otoneko1102` namespace (see [Publishing Extensions](https://github.com/eclipse-openvsx/openvsx/wiki/Publishing-Extensions))

### Changelog

`CHANGELOG.md` is generated with [git-cliff](https://git-cliff.org) (config in [`cliff.toml`](cliff.toml)) from commit messages since the last tag, grouped by [Conventional Commits](https://www.conventionalcommits.org/) type — `feat` → Added, `fix` → Fixed, `perf` → Performance, `refactor`/`revert` → Changed. Everything else (`chore`, `docs`, `test`, `style`, `ci`, `build`, `release`, merge commits) is left out, the same way it always was when this was written by hand. Write commit subjects with that in mind — they end up as changelog lines close to verbatim.

To preview what the next release's entry would look like without touching anything:

```sh
npx git-cliff --unreleased --tag vX.Y.Z
```

Tagging happens only after publishing succeeded, so a failed release leaves no dangling tag. Tick `dry_run` to rehearse the whole pipeline without publishing, committing or tagging.

To publish locally instead, copy `.env.example` to `.env`, fill in `VSCE_PAT`, and run `npm run publish` (optionally `npm run publish -- patch`). This publishes to the VS Code Marketplace only.
