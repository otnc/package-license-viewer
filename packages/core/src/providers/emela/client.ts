import type { LicenseCache } from "../../cache";
import { getSetting } from "../../config";
import { checkCancelled, fetchText, NotFoundError } from "../../net";
import type { CancellationLike } from "../types";
import { decodePomeManifest, type PomeManifest } from "./local";
import { escapeSourcePath } from "./spec";

export type ManifestResult =
  { kind: "found"; manifest: PomeManifest; proxy: string } | { kind: "unknown"; reason: string };

/** The page a Pome's hover title links to. pkgs.emela.dev has one page per Pome, not per version */
export function pomePageUrl(sourcePath: string): string {
  return `https://pkgs.emela.dev/${sourcePath}`;
}

/**
 * Reads a version's `Pome.toml` from the Pome proxy (`<proxy>/<path>/@v/<version>.toml`).

 * That one file is all a license needs: `[pome].license` is the author's declaration, and nothing else in the version is consulted. Proxies are tried in the order `EMELA_POMEPROXY` lists them, moving on only when one answers that the version does not exist (404 or 410), as `emela` does. A version's contents never change once ingested, so a found answer is cached; a miss is not, since the proxy ingests a fresh tag on first request.
 */
export class PomeProxyClient {
  private epoch = 0;

  constructor(private readonly cache: LicenseCache) {}

  invalidate(): void {
    this.epoch++;
  }

  async manifest(
    sourcePath: string,
    version: string,
    proxies: readonly string[],
    token: CancellationLike
  ): Promise<ManifestResult> {
    const key = `emela:manifest:v1:${sourcePath}@${version}`;
    const cached = this.cache.get<{ manifest: PomeManifest; proxy: string }>(key);
    if (cached) return { kind: "found", ...cached };
    if (!getSetting("emela.useRegistry", true)) {
      return { kind: "unknown", reason: "Pome proxy lookups are disabled" };
    }
    if (proxies.length === 0) {
      return { kind: "unknown", reason: "no Pome proxy is configured (`EMELA_POMEPROXY`)" };
    }

    const epoch = this.epoch;
    for (const proxy of proxies) {
      // The version is not escaped in proxy URLs, only the source path
      const url = `${proxy}/${escapeSourcePath(sourcePath)}/@v/${version}.toml`;
      try {
        checkCancelled(token);
        const manifest = decodePomeManifest(await fetchText(url, token));
        checkCancelled(token);
        if (!manifest)
          return { kind: "unknown", reason: "the proxy served an unreadable Pome.toml" };
        if (epoch === this.epoch) this.cache.set(key, { manifest, proxy });
        return { kind: "found", manifest, proxy };
      } catch (error) {
        if (token.isCancellationRequested) return { kind: "unknown", reason: "cancelled" };
        if (error instanceof NotFoundError || /\bHTTP 410\b/.test(String(error))) continue;
        return { kind: "unknown", reason: `Pome proxy lookup failed: ${String(error)}` };
      }
    }
    return { kind: "unknown", reason: "the Pome proxy has no record of this version" };
  }
}
