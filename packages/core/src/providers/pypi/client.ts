import type { LicenseCache } from "../../cache";
import { getSetting } from "../../config";
import { checkCancelled, fetchJson, NotFoundError, record } from "../../net";
import type { CancellationLike } from "../types";
import { decodePypiInfo, type PackageMetadata } from "./metadata";

export interface PublishedVersion {
  readonly version: string;
  /** Every file of the release is yanked (PEP 592), so only an exact pin may select it */
  readonly yanked: boolean;
}

export type MetadataResult =
  | { readonly kind: "found"; readonly metadata: PackageMetadata }
  | { readonly kind: "missing" }
  | { readonly kind: "unknown"; readonly reason: string };

export type VersionsResult =
  | { readonly kind: "found"; readonly versions: readonly PublishedVersion[] }
  | { readonly kind: "unknown"; readonly reason: string };

const metadataKey = (key: string, version: string) => `pypi:metadata:v1:${key}:${version}`;
const versionsKey = (key: string) => `pypi:versions:v1:${key}`;

/**
 * Reads release metadata from [PyPI's JSON API](https://docs.pypi.org/api/json/).
 *
 * `/pypi/<name>/<version>/json` answers one release. `/pypi/<name>/json` lists every release with
 * its files, which is the only way to tell which are yanked; it can run to megabytes for a
 * project with thousands of releases, so only the version list is kept, never the response. Its
 * `info` describes the latest release and is cached as that release's metadata, so resolving a
 * range that the latest release satisfies costs one request. PyPI is a CDN, so requests run in
 * parallel under `maxConcurrentRequests`; only found answers are cached.
 */
export class PypiClient {
  private epoch = 0;

  constructor(private readonly cache: LicenseCache) {}

  invalidate(): void {
    this.epoch++;
  }

  async metadata(key: string, version: string, token: CancellationLike): Promise<MetadataResult> {
    const cached = this.cache.get<PackageMetadata>(metadataKey(key, version));
    if (cached) return { kind: "found", metadata: cached };
    if (!getSetting("pypi.useRegistry", true)) {
      return { kind: "unknown", reason: "registry disabled and no cached PyPI metadata" };
    }
    const epoch = this.epoch;
    try {
      checkCancelled(token);
      const json = await fetchJson<unknown>(
        `https://pypi.org/pypi/${encodeURIComponent(key)}/${encodeURIComponent(version)}/json`,
        token
      );
      checkCancelled(token);
      const metadata = record(json) ? decodePypiInfo(json.info) : undefined;
      if (!metadata) throw new Error("invalid PyPI response");
      if (epoch === this.epoch) this.cache.set(metadataKey(key, version), metadata);
      return { kind: "found", metadata };
    } catch (error) {
      if (error instanceof NotFoundError) return { kind: "missing" };
      return { kind: "unknown", reason: failure(error, token) };
    }
  }

  async versions(key: string, token: CancellationLike): Promise<VersionsResult> {
    const cached = this.cache.get<PublishedVersion[]>(versionsKey(key));
    if (cached) return { kind: "found", versions: cached };
    if (!getSetting("pypi.useRegistry", true)) {
      return { kind: "unknown", reason: "registry disabled and no cached PyPI versions" };
    }
    const epoch = this.epoch;
    try {
      checkCancelled(token);
      const json = await fetchJson<unknown>(
        `https://pypi.org/pypi/${encodeURIComponent(key)}/json`,
        token
      );
      checkCancelled(token);
      if (!record(json) || !record(json.releases)) throw new Error("invalid PyPI response");
      const versions: PublishedVersion[] = [];
      for (const [version, files] of Object.entries(json.releases)) {
        // A release without files cannot be installed, so no tool would select it
        if (!Array.isArray(files) || files.length === 0) continue;
        versions.push({
          version,
          yanked: files.every((file) => record(file) && file.yanked === true),
        });
      }
      const latest = decodePypiInfo(json.info);
      if (epoch === this.epoch) {
        this.cache.set(versionsKey(key), versions);
        if (latest) this.cache.set(metadataKey(key, latest.version), latest);
      }
      return { kind: "found", versions };
    } catch (error) {
      if (error instanceof NotFoundError) {
        return { kind: "unknown", reason: "package not found on PyPI" };
      }
      return { kind: "unknown", reason: failure(error, token) };
    }
  }
}

function failure(error: unknown, token: CancellationLike): string {
  return token.isCancellationRequested ? "cancelled" : `PyPI lookup failed: ${String(error)}`;
}
