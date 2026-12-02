import type { LicenseCache } from "../../cache";
import { getSetting } from "../../config";
import { TtlCache } from "../../ttlCache";
import type {
  CancellationLike,
  DependencyEntry,
  LicenseInfo,
  LicenseProvider,
  ProviderHost,
  TextDocumentLike,
  UriLike,
} from "../types";
import { joinUriPath } from "../uri";
import { PypiClient } from "./client";
import { PypiEntry, type ManifestKind } from "./entry";
import { InstalledLookup } from "./installed";
import {
  parseLock,
  selectLocked,
  type LockFormat,
  type LockedVersion,
  type ParsedLock,
} from "./lockfile";
import type { PackageMetadata } from "./metadata";
import { parsePipfile } from "./pipfile";
import { parsePyproject } from "./pyproject";
import { parseRequirementsTxt } from "./requirements";
import { constraintContains, parseVersion, selectVersion, type Constraint } from "./spec";

/** Remember lockfile reads briefly so typing does not re-read them on every keystroke */
const LOCK_TEXT_TTL_MS = 15_000;
const MAX_LOCK_TEXTS = 200;

/**
 * Provider for Python manifests: `pyproject.toml` (PEP 621, PEP 735, Poetry, PDM, uv),
 * `requirements*.txt` / `requirements*.in`, and `Pipfile`.
 *
 * Resolution order mirrors the npm and Composer providers:
 *  1. the project's virtual environment (`.venv` / `venv`) — offline, and `METADATA` carries the
 *     license, so a hit there is an answer
 *  2. a lockfile beside the manifest (`uv.lock`, found up to a uv workspace root, `poetry.lock`,
 *     `pdm.lock`, `pylock.toml`, or `Pipfile.lock` for a Pipfile) — none of them carries a
 *     license, so a pin only fixes which release PyPI is asked about
 *  3. PyPI — the highest non-yanked release satisfying the constraint
 *
 * An installed or locked version that no longer satisfies the manifest falls through. When a
 * custom index is configured, a package name is sent to PyPI only if a lock records PyPI as its
 * source. Nothing runs `pip`, `uv`, `poetry` or Python itself.
 */
export class PypiLicenseProvider implements LicenseProvider {
  readonly id = "pypi";

  private readonly installed: InstalledLookup;
  private readonly client: PypiClient;
  /** The last parse of each open manifest, reused as long as its text has not changed */
  private readonly manifestCache = new Map<
    string,
    { readonly text: string; readonly entries: PypiEntry[] }
  >();
  /** The last parse of each lockfile, reused as long as its text has not changed */
  private readonly lockCache = new Map<
    string,
    { readonly text: string; readonly parsed: ParsedLock | undefined }
  >();
  private readonly lockTexts = new TtlCache<string | undefined>(LOCK_TEXT_TTL_MS, MAX_LOCK_TEXTS);

  constructor(
    cache: LicenseCache,
    private readonly host: ProviderHost
  ) {
    this.installed = new InstalledLookup(host.fs);
    this.client = new PypiClient(cache);
  }

  supports(document: TextDocumentLike): boolean {
    return manifestKindOf(this.host.parseUri(document.uri).path) !== undefined;
  }

  isEnabled(): boolean {
    return getSetting("pypi.enabled", true);
  }

  parse(document: TextDocumentLike): PypiEntry[] {
    const text = document.getText();
    const cached = this.manifestCache.get(document.uri);
    if (cached && cached.text === text) return cached.entries;
    const entries = parseManifest(
      manifestKindOf(this.host.parseUri(document.uri).path),
      text,
      document.uri
    );
    this.manifestCache.set(document.uri, { text, entries });
    return entries;
  }

  cacheKey(entry: DependencyEntry): string {
    if (!(entry instanceof PypiEntry)) return `pypi:invalid:${entry.name}`;
    const { declaration } = entry;
    return `pypi:${JSON.stringify([
      entry.manifestUri,
      entry.key,
      entry.spec,
      declaration.kind,
      declaration.kind === "index" && declaration.pypiOnly,
    ])}`;
  }

  invalidate(): void {
    this.installed.invalidate();
    this.client.invalidate();
    this.manifestCache.clear();
    this.lockCache.clear();
    this.lockTexts.clear();
  }

  async resolve(
    entry: DependencyEntry,
    document: TextDocumentLike,
    token: CancellationLike
  ): Promise<LicenseInfo> {
    if (!(entry instanceof PypiEntry)) return { source: "unknown", detail: "invalid Python entry" };
    const { declaration } = entry;
    const manifestDir = joinUriPath(this.host.parseUri(document.uri), "..");

    // 1. Whatever is installed wins
    const installed = await this.installed.find(manifestDir, entry.key);
    if (installed) {
      const via = `installed package (\`${installed.environment}\`)`;
      if (declaration.kind === "direct") return report(installed, "local", via, undefined);
      const version = parseVersion(installed.version);
      if (
        !declaration.constraint ||
        (version && constraintContains(declaration.constraint, version))
      ) {
        return report(
          installed,
          "local",
          via,
          declaration.pypiOnly && !installed.direct ? entry.key : undefined,
          declaration.constraint ? undefined : "version constraint could not be checked"
        );
      }
    }
    if (declaration.kind === "direct") return { source: "skipped", detail: declaration.reason };

    // 2. A lockfile pins the version; PyPI still has to supply the license
    const locked = getSetting("pypi.useLockfiles", true)
      ? await this.locked(entry, manifestDir, declaration.constraint)
      : undefined;
    if (locked && (declaration.pypiOnly || locked.fromPypi)) {
      const via = `${locked.file} + PyPI`;
      const result = await this.client.metadata(entry.key, locked.version, token);
      if (result.kind === "found") return report(result.metadata, "lockfile", via, entry.key);
      return {
        source: "unknown",
        version: locked.version,
        via,
        detail:
          result.kind === "missing" ? "locked version is not published on PyPI" : result.reason,
      };
    }

    // 3. PyPI
    if (!declaration.pypiOnly) {
      return {
        source: "skipped",
        detail: "a custom package index is configured, so the name is not sent to PyPI",
      };
    }
    if (!declaration.constraint) {
      return { source: "unknown", detail: "unsupported version constraint" };
    }
    return this.fromRegistry(entry.key, declaration.constraint, token);
  }

  private async fromRegistry(
    key: string,
    constraint: Constraint,
    token: CancellationLike
  ): Promise<LicenseInfo> {
    // A pinned `==` release is asked for directly; PEP 592 lets a pin select a yanked one
    const pin = exactPin(constraint);
    if (pin) {
      const result = await this.client.metadata(key, pin, token);
      if (result.kind === "found") return report(result.metadata, "registry", "pypi.org", key);
      if (result.kind === "unknown") return { source: "unknown", detail: result.reason };
    }
    const listed = await this.client.versions(key, token);
    if (listed.kind === "unknown") return { source: "unknown", detail: listed.reason };
    const candidates = listed.versions.flatMap((published) => {
      const version = published.yanked ? undefined : parseVersion(published.version);
      return version ? [{ text: published.version, version }] : [];
    });
    const selected = selectVersion(constraint, candidates);
    if (!selected) return { source: "unknown", detail: "no PyPI release satisfies the constraint" };
    const result = await this.client.metadata(key, selected.text, token);
    if (result.kind === "found") return report(result.metadata, "registry", "pypi.org", key);
    return {
      source: "unknown",
      version: selected.text,
      detail: result.kind === "missing" ? "release metadata not found on PyPI" : result.reason,
    };
  }

  private async locked(
    entry: PypiEntry,
    manifestDir: UriLike,
    constraint: Constraint | undefined
  ): Promise<(LockedVersion & { readonly file: LockFormat }) | undefined> {
    for (const [format, uri] of await this.lockCandidates(entry.manifestKind, manifestDir)) {
      const text = await this.readText(uri);
      if (text === undefined) continue;
      const selected = selectLocked(
        this.parsedLock(uri.toString(), format, text),
        entry.key,
        constraint
      );
      if (selected) return { ...selected, file: format };
    }
    return undefined;
  }

  private async lockCandidates(
    kind: ManifestKind,
    manifestDir: UriLike
  ): Promise<[LockFormat, UriLike][]> {
    switch (kind) {
      case "pipfile":
        return [["Pipfile.lock", joinUriPath(manifestDir, "Pipfile.lock")]];
      case "requirements":
        return [];
      case "pyproject": {
        const candidates: [LockFormat, UriLike][] = [];
        const uvLock = await this.nearestUvLock(manifestDir);
        if (uvLock) candidates.push(["uv.lock", uvLock]);
        for (const format of ["poetry.lock", "pdm.lock", "pylock.toml"] as const) {
          candidates.push([format, joinUriPath(manifestDir, format)]);
        }
        return candidates;
      }
    }
  }

  /** A uv workspace has one `uv.lock`, at its root, for every member's `pyproject.toml` */
  private async nearestUvLock(directory: UriLike): Promise<UriLike | undefined> {
    for (let current = directory; ;) {
      const candidate = joinUriPath(current, "uv.lock");
      if ((await this.readText(candidate)) !== undefined) return candidate;
      const parent = joinUriPath(current, "..");
      if (parent.path === current.path) return undefined;
      current = parent;
    }
  }

  private async readText(uri: UriLike): Promise<string | undefined> {
    const key = uri.toString();
    const cached = this.lockTexts.get(key);
    if (cached) return cached.value;
    let text: string | undefined;
    try {
      text = new TextDecoder().decode(await this.host.fs.readFile(uri));
    } catch {
      text = undefined;
    }
    this.lockTexts.set(key, text);
    return text;
  }

  private parsedLock(uriKey: string, format: LockFormat, text: string): ParsedLock | undefined {
    const cached = this.lockCache.get(uriKey);
    if (cached && cached.text === text) return cached.parsed;
    const parsed = parseLock(format, text);
    this.lockCache.set(uriKey, { text, parsed });
    return parsed;
  }
}

/** Which kind of Python manifest a path is, if any */
export function manifestKindOf(path: string): ManifestKind | undefined {
  if (/\/(?:site-packages|node_modules)\//.test(path)) return undefined;
  const segments = path.split("/");
  const base = segments[segments.length - 1];
  if (base === "pyproject.toml") return "pyproject";
  if (base === "Pipfile") return "pipfile";
  if (/^(?:.*[-_.])?requirements(?:[-_.].*)?\.(?:txt|in)$/i.test(base)) return "requirements";
  if (segments[segments.length - 2] === "requirements" && /\.(?:txt|in)$/i.test(base)) {
    return "requirements";
  }
  return undefined;
}

function parseManifest(
  kind: ManifestKind | undefined,
  text: string,
  manifestUri: string
): PypiEntry[] {
  switch (kind) {
    case "pyproject":
      return parsePyproject(text, manifestUri);
    case "requirements":
      return parseRequirementsTxt(text, manifestUri);
    case "pipfile":
      return parsePipfile(text, manifestUri);
    case undefined:
      return [];
  }
}

/** The version of a lone `==X` specifier, which names exactly one release */
function exactPin(constraint: Constraint): string | undefined {
  if (constraint.length !== 1 || constraint[0].length !== 1) return undefined;
  const [specifier] = constraint[0];
  return specifier.operator === "==" && !specifier.wildcard && !specifier.version?.local
    ? specifier.text
    : undefined;
}

function report(
  metadata: PackageMetadata,
  source: "local" | "lockfile" | "registry",
  via: string,
  pypiKey: string | undefined,
  detail?: string
): LicenseInfo {
  const note = detail ?? (metadata.license ? undefined : "no license declared");
  return {
    source,
    version: metadata.version,
    via,
    ...(metadata.license ? { license: metadata.license } : {}),
    ...(metadata.homepage ? { homepage: metadata.homepage } : {}),
    ...(metadata.repository ? { repository: metadata.repository } : {}),
    ...(metadata.pythonVersion ? { pythonVersion: metadata.pythonVersion } : {}),
    ...(pypiKey
      ? {
          packagePageUrl: `https://pypi.org/project/${pypiKey}/${encodeURIComponent(metadata.version)}/`,
        }
      : {}),
    ...(note ? { detail: note } : {}),
  };
}

export { PypiEntry } from "./entry";
