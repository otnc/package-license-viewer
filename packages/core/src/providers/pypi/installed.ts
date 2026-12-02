import { TtlCache } from "../../ttlCache";
import type { FileSystemLike, UriLike } from "../types";
import { joinUriPath } from "../uri";
import { parseCoreMetadata, type PackageMetadata } from "./metadata";
import { normalizeName } from "./requirement";

/** Remember lookups briefly so typing does not re-read the environment on every keystroke */
const CACHE_TTL_MS = 15_000;
/** Upper bound so a workspace with many manifests cannot grow this without limit */
const MAX_CACHE_ENTRIES = 200;
/** The directory names uv, PDM, Poetry (`virtualenvs.in-project`) and `python -m venv` use */
const ENVIRONMENT_NAMES = [".venv", "venv"];

export interface InstalledPackage extends PackageMetadata {
  /** The virtual environment's directory name, e.g. `.venv` */
  readonly environment: string;
  /** Installed from a URL, path or VCS checkout rather than an index (PEP 610 `direct_url.json`) */
  readonly direct: boolean;
}

interface Environment {
  readonly name: string;
  /** Each installed distribution's `*.dist-info` directory, by PEP 503 name */
  readonly distributions: ReadonlyMap<string, UriLike>;
}

/**
 * Find a package installed in the project's virtual environment: the nearest `.venv` or `venv`
 * holding a `pyvenv.cfg`, in the manifest's directory or above it (a uv workspace keeps one
 * environment at its root). Its `site-packages` is `Lib/site-packages` on Windows and
 * `lib/python3.X/site-packages` elsewhere. Each `<name>-<version>.dist-info/METADATA` there carries
 * the installed version and license, so a hit needs no network at all.
 *
 * Environments outside the project — Poetry's and Pipenv's defaults under the user's cache
 * directory, conda, `$VIRTUAL_ENV` — are not looked for.
 */
export class InstalledLookup {
  private environments = new TtlCache<Environment | undefined>(CACHE_TTL_MS, MAX_CACHE_ENTRIES);
  private packages = new TtlCache<InstalledPackage | undefined>(CACHE_TTL_MS, MAX_CACHE_ENTRIES);

  constructor(private readonly fs: FileSystemLike) {}

  invalidate(): void {
    this.environments.clear();
    this.packages.clear();
  }

  async find(manifestDir: UriLike, key: string): Promise<InstalledPackage | undefined> {
    const environment = await this.environment(manifestDir);
    const distInfo = environment?.distributions.get(key);
    if (!environment || !distInfo) return undefined;
    const cacheKey = distInfo.toString();
    const cached = this.packages.get(cacheKey);
    if (cached) return cached.value;
    const found = await this.readDistribution(environment.name, distInfo);
    this.packages.set(cacheKey, found);
    return found;
  }

  private async environment(directory: UriLike): Promise<Environment | undefined> {
    const cacheKey = directory.toString();
    const cached = this.environments.get(cacheKey);
    if (cached) return cached.value;
    let found: Environment | undefined;
    for (let current = directory; !found;) {
      for (const name of ENVIRONMENT_NAMES) {
        const root = joinUriPath(current, name);
        if (await this.exists(joinUriPath(root, "pyvenv.cfg"))) {
          found = { name, distributions: await this.distributions(root) };
          break;
        }
      }
      const parent = joinUriPath(current, "..");
      if (parent.path === current.path) break;
      current = parent;
    }
    this.environments.set(cacheKey, found);
    return found;
  }

  private async distributions(root: UriLike): Promise<Map<string, UriLike>> {
    const sitePackages = [joinUriPath(root, "Lib", "site-packages")];
    for (const entry of await this.list(joinUriPath(root, "lib"))) {
      if (/^python\d/.test(entry))
        sitePackages.push(joinUriPath(root, "lib", entry, "site-packages"));
    }
    const distributions = new Map<string, UriLike>();
    for (const directory of sitePackages) {
      for (const entry of await this.list(directory)) {
        // `<name>-<version>.dist-info`, the name escaped so that it holds no `-` (PEP 427)
        const match = /^([^-]+)-[^-]+\.dist-info$/.exec(entry);
        const key = match && normalizeName(match[1]);
        if (key && !distributions.has(key)) distributions.set(key, joinUriPath(directory, entry));
      }
    }
    return distributions;
  }

  private async readDistribution(
    environment: string,
    distInfo: UriLike
  ): Promise<InstalledPackage | undefined> {
    let text: string;
    try {
      text = new TextDecoder().decode(await this.fs.readFile(joinUriPath(distInfo, "METADATA")));
    } catch {
      return undefined;
    }
    const metadata = parseCoreMetadata(text);
    if (!metadata) return undefined;
    return {
      ...metadata,
      environment,
      direct: await this.exists(joinUriPath(distInfo, "direct_url.json")),
    };
  }

  private async exists(uri: UriLike): Promise<boolean> {
    try {
      await this.fs.stat(uri);
      return true;
    } catch {
      return false;
    }
  }

  private async list(uri: UriLike): Promise<readonly string[]> {
    try {
      return await this.fs.readDirectory(uri);
    } catch {
      return [];
    }
  }
}
