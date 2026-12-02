import type { DependencyEntry } from "../types";
import { normalizeName } from "./requirement";
import type { Constraint } from "./spec";

export type PypiDeclaration =
  | {
      readonly kind: "index";
      /** `undefined` when the version constraint could not be read */
      readonly constraint: Constraint | undefined;
      /**
       * Whether the manifest lets this package come only from PyPI. `false` when a custom index
       * is configured for it, or for every package: then its name must not be sent to pypi.org
       * unless a lockfile records PyPI as where it came from.
       */
      readonly pypiOnly: boolean;
    }
  /** A git, path, URL or workspace dependency: only what is installed can answer for it */
  | { readonly kind: "direct"; readonly reason: string };

/** Which manifest an entry came from, which decides the lockfiles that can pin it */
export type ManifestKind = "pyproject" | "requirements" | "pipfile";

export class PypiEntry implements DependencyEntry {
  /** The PEP 503 name every lookup uses */
  readonly key: string;

  constructor(
    readonly name: string,
    readonly spec: string,
    readonly section: string,
    readonly line: number,
    readonly declaration: PypiDeclaration,
    readonly manifestUri: string,
    readonly manifestKind: ManifestKind
  ) {
    this.key = normalizeName(name);
  }
}
