import * as os from "node:os";
import * as path from "node:path";
import { record } from "../../net";
import { TtlCache } from "../../ttlCache";
import { readText } from "../moonbit/installed";
import { parseTomlData } from "../pypi/toml";
import type { ProviderHost, UriLike } from "../types";
import { fileUriFromPath, joinUriPath } from "../uri";
import { LOCKFILE } from "./parse";
import { escapeSourcePath, isLicenseExpression, isPomeVersion } from "./spec";

/** Remember lockfile reads briefly so typing does not re-read the disk on every keystroke */
const CACHE_TTL_MS = 15_000;
const MAX_CACHE_ENTRIES = 500;

/** What a version's own `Pome.toml` says about itself */
export interface PomeManifest {
  readonly name?: string;
  readonly version?: string;
  /** A valid SPDX expression, or undefined when none is declared */
  readonly license?: string;
  /** `[pome].emela`, the minimum compiler version, as a range (`>= 0.29.0`) */
  readonly emelaVersion?: string;
  /** Set when `license` is present but not a valid SPDX expression */
  readonly invalidLicense?: boolean;
}

/**
 * Read the parts of a `Pome.toml` that matter here.

 * A `license` that is not a string, or not an SPDX expression, is what the compiler treats as declaring no license in a dependency, so it is reported the same way rather than shown.
 */
export function decodePomeManifest(text: string): PomeManifest | undefined {
  const data = parseTomlData(text);
  if (!data || !record(data.pome)) return undefined;
  const pome = data.pome;
  const raw = pome.license;
  const license =
    typeof raw === "string" && isLicenseExpression(raw)
      ? raw.trim().replace(/\s+/g, " ")
      : undefined;
  return {
    name: typeof pome.name === "string" ? pome.name : undefined,
    version: typeof pome.version === "string" ? pome.version : undefined,
    license,
    ...(typeof pome.emela === "string" && /^\d+(?:\.\d+){0,2}$/.test(pome.emela.trim())
      ? { emelaVersion: `>= ${pome.emela.trim()}` }
      : {}),
    ...(raw !== undefined && license === undefined ? { invalidLicense: true } : {}),
  };
}

/** The versions `Pome.lock` pins, by source path */
export function parsePomeLock(text: string): ReadonlyMap<string, string> {
  const versions = new Map<string, string>();
  const data = parseTomlData(text);
  if (!data || !Array.isArray(data.pome)) return versions;
  for (const item of data.pome) {
    if (record(item) && typeof item.path === "string" && typeof item.version === "string") {
      if (isPomeVersion(item.version)) versions.set(item.path, item.version);
    }
  }
  return versions;
}

/**
 * The environment the `emela` command reads, as far as resolving a license needs it.

 * - `EMELA_POMEPROXY`: proxies tried in order; `direct` entries are git and are not followed here, `off` disables fetching. `emela` rejects a list holding anything else (including `off` beside other entries), so nothing is requested for one.
 * - `EMELA_POMEPRIVATE`: source path prefixes, compared element by element, whose names must not be sent to a proxy.
 * - `EMELA_POME_CACHE`: where verified versions are kept, `~/.emela/pomes` by default.
 */
export function pomeProxies(env: NodeJS.ProcessEnv = process.env): string[] {
  const value = env.EMELA_POMEPROXY ?? "https://pomes.emela.dev,direct";
  if (value.trim() === "off") return [];
  const entries = value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const isUrl = (entry: string) => /^https?:\/\//.test(entry);
  if (!entries.every((entry) => entry === "direct" || isUrl(entry))) return [];
  return entries.filter(isUrl).map((entry) => entry.replace(/\/+$/, ""));
}

export function isPrivatePome(sourcePath: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const prefixes = (env.EMELA_POMEPRIVATE ?? "")
    .split(",")
    .map((prefix) => prefix.trim().replace(/\/+$/, ""))
    .filter((prefix) => prefix.length > 0);
  return prefixes.some((prefix) => sourcePath === prefix || sourcePath.startsWith(`${prefix}/`));
}

/**
 * Reads what `emela pome` left on disk: the project's `Pome.lock`, and the verified `Pome.toml` of each version in the Pome cache. Neither needs the network, and the cache only ever holds versions whose hash was checked.
 */
export class PomeDisk {
  private readonly locks = new TtlCache<Promise<ReadonlyMap<string, string>>>(
    CACHE_TTL_MS,
    MAX_CACHE_ENTRIES
  );

  constructor(private readonly host: ProviderHost) {}

  invalidate(): void {
    this.locks.clear();
  }

  /** The version `Pome.lock` beside this manifest selected for the Pome, if any */
  async lockedVersion(manifestUri: UriLike, sourcePath: string): Promise<string | undefined> {
    const lockUri = joinUriPath(manifestUri, "..", LOCKFILE);
    const key = lockUri.toString();
    let versions = this.locks.get(key)?.value;
    if (!versions) {
      versions = readText(this.host.fs, lockUri).then((text) =>
        text === undefined ? new Map<string, string>() : parsePomeLock(text)
      );
      this.locks.set(key, versions);
    }
    return (await versions).get(sourcePath);
  }

  /** The verified `Pome.toml` of one version, from the cache `emela pome` fills */
  async cachedManifest(sourcePath: string, version: string): Promise<PomeManifest | undefined> {
    const cache = this.cacheDir();
    if (!cache) return undefined;
    const escaped = escapeSourcePath(sourcePath).split("/");
    const candidates = [
      joinUriPath(cache, "download", ...escaped, "@v", `${version}.toml`),
      joinUriPath(
        cache,
        ...escaped.slice(0, -1),
        `${escaped[escaped.length - 1]}@${version}`,
        "Pome.toml"
      ),
    ];
    for (const uri of candidates) {
      const text = await readText(this.host.fs, uri);
      const manifest = text === undefined ? undefined : decodePomeManifest(text);
      if (manifest) return manifest;
    }
    return undefined;
  }

  private cacheDir(): UriLike | undefined {
    const configured = process.env.EMELA_POME_CACHE?.trim();
    if (configured) return this.host.parseUri(fileUriFromPath(configured));
    const home = os.homedir();
    return home
      ? this.host.parseUri(fileUriFromPath(path.join(home, ".emela", "pomes")))
      : undefined;
  }
}
