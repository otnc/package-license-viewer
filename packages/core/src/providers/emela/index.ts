import type { LicenseCache } from "../../cache";
import { getSetting } from "../../config";
import type {
  CancellationLike,
  DependencyEntry,
  LicenseInfo,
  LicenseProvider,
  ProviderHost,
  TextDocumentLike,
} from "../types";
import { pomePageUrl, PomeProxyClient } from "./client";
import { isPrivatePome, PomeDisk, pomeProxies, type PomeManifest } from "./local";
import { isPomeManifestPath, parsePomeManifest, PomeEntry } from "./parse";
import { githubLocation } from "./spec";

/**
 * Provider for Emela Pome manifests (`Pome.toml`).

 * A Pome declares its license in `[pome].license` of its own `Pome.toml`, as an SPDX expression. A requirement in `[dependencies]` is a minimum (minimal version selection), so the version is taken from `Pome.lock` beside the manifest when it pins one, and from the requirement otherwise.

 * Resolution order:
 *  1. The Pome cache (`$EMELA_POME_CACHE`, `~/.emela/pomes`) — the verified `Pome.toml` of every version `emela pome` fetched. Offline.
 *  2. The Pome proxy — `<proxy>/<path>/@v/<version>.toml`, from the proxies `EMELA_POMEPROXY` lists.

 * A Pome matching `EMELA_POMEPRIVATE` is never sent to a proxy, and one in `[replace]` is built from a local directory, so it is left un-annotated.
 */
export class EmelaLicenseProvider implements LicenseProvider {
  readonly id = "emela";

  private readonly disk: PomeDisk;
  private readonly client: PomeProxyClient;

  constructor(
    cache: LicenseCache,
    private readonly host: ProviderHost
  ) {
    this.disk = new PomeDisk(host);
    this.client = new PomeProxyClient(cache);
  }

  supports(document: TextDocumentLike): boolean {
    const path = this.host.parseUri(document.uri).path;
    // A dependency's own Pome.toml, extracted into the cache as `<path>@<version>/`, is not a project manifest
    return isPomeManifestPath(path) && !/\/[^/]*@v[^/]*\//.test(path);
  }

  isEnabled(): boolean {
    return getSetting("emela.enabled", true);
  }

  parse(document: TextDocumentLike): PomeEntry[] {
    return parsePomeManifest(document.getText(), document.uri.toString());
  }

  cacheKey(entry: DependencyEntry): string {
    // The version comes from the `Pome.lock` beside the manifest, so the result depends on where that is
    return entry instanceof PomeEntry
      ? `emela:${JSON.stringify([entry.manifestUri, entry.name, entry.section, entry.declaration])}`
      : `emela:invalid:${entry.name}`;
  }

  invalidate(): void {
    this.disk.invalidate();
    this.client.invalidate();
  }

  async resolve(
    entry: DependencyEntry,
    document: TextDocumentLike,
    token: CancellationLike
  ): Promise<LicenseInfo> {
    if (!(entry instanceof PomeEntry)) {
      return { source: "unknown", detail: "invalid Pome entry" };
    }
    const declaration = entry.declaration;
    if (declaration.kind !== "pome") {
      return { source: declaration.kind, detail: declaration.reason };
    }
    const sourcePath = declaration.path;
    const locked = await this.disk.lockedVersion(this.host.parseUri(document.uri), sourcePath);
    const version = locked ?? declaration.version;
    const pinnedBy = locked ? "`Pome.lock`" : "minimum in `Pome.toml`";
    const isPrivate = isPrivatePome(sourcePath);

    const cached = await this.disk.cachedManifest(sourcePath, version);
    if (cached) {
      return describe(sourcePath, version, cached, isPrivate, {
        source: "local",
        via: `${pinnedBy} + Pome cache`,
      });
    }

    if (isPrivate) {
      return { source: "skipped", version, detail: "private Pome (`EMELA_POMEPRIVATE`)" };
    }

    const result = await this.client.manifest(sourcePath, version, pomeProxies(), token);
    const via = `${pinnedBy} + Pome proxy`;
    if (result.kind === "unknown") {
      return { source: "unknown", version, via, detail: result.reason };
    }
    return describe(sourcePath, version, result.manifest, false, { source: "registry", via });
  }
}

function describe(
  sourcePath: string,
  version: string,
  manifest: PomeManifest,
  isPrivate: boolean,
  origin: Pick<LicenseInfo, "source" | "via">
): LicenseInfo {
  const github = githubLocation(sourcePath);
  return {
    ...origin,
    license: manifest.license,
    version,
    repository: github ? repositoryUrl(github, version) : undefined,
    // pkgs.emela.dev indexes what the public proxy serves, and that is github.com only
    packagePageUrl: github && !isPrivate ? pomePageUrl(sourcePath) : undefined,
    detail: manifest.license
      ? undefined
      : manifest.invalidLicense
        ? "`[pome].license` is not a valid SPDX expression"
        : "this Pome declares no license",
    ...(manifest.emelaVersion ? { emelaVersion: manifest.emelaVersion } : {}),
  };
}

/** The repository, or for a directory Pome that directory at the version's tag (`<dir>/vX.Y.Z`) */
function repositoryUrl(
  github: { owner: string; repo: string; directory?: string },
  version: string
): string {
  const base = `https://github.com/${github.owner}/${github.repo}`;
  return github.directory
    ? `${base}/tree/${github.directory}/${version}/${github.directory}`
    : base;
}

export { parsePomeManifest, PomeEntry } from "./parse";
