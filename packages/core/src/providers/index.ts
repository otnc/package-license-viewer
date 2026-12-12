import type { LicenseCache } from "../cache";
import { ComposerLicenseProvider } from "./composer";
import { CratesLicenseProvider } from "./crates";
import { EmelaLicenseProvider } from "./emela";
import { GoLicenseProvider } from "./go";
import { JsrLicenseProvider } from "./jsr";
import { MoonbitLicenseProvider } from "./moonbit";
import { NpmLicenseProvider } from "./npm";
import { PypiLicenseProvider } from "./pypi";
import { RubyGemsLicenseProvider } from "./rubygems";
import type { LicenseProvider, ProviderHost, TextDocumentLike } from "./types";

export * from "./types";
export { ComposerLicenseProvider } from "./composer";
export { CratesLicenseProvider } from "./crates";
export { workspaceManifestUri } from "./crates/workspace";
export { EmelaLicenseProvider } from "./emela";
export { GoLicenseProvider } from "./go";
export { JsrLicenseProvider } from "./jsr";
export { MoonbitLicenseProvider } from "./moonbit";
export { NpmLicenseProvider } from "./npm";
export { PypiLicenseProvider } from "./pypi";
export { RubyGemsLicenseProvider } from "./rubygems";

/**
 * Build the set of providers.

 * To support another ecosystem, implement `LicenseProvider` and add it to this array — no other file needs to change. Remember to add the language to `activationEvents` in package.json as well.
 */
export function createProviders(cache: LicenseCache, host: ProviderHost): LicenseProvider[] {
  return [
    new NpmLicenseProvider(cache, host),
    new JsrLicenseProvider(cache, host),
    new CratesLicenseProvider(cache, host),
    new MoonbitLicenseProvider(cache, host),
    new GoLicenseProvider(cache, host),
    new RubyGemsLicenseProvider(cache, host),
    new ComposerLicenseProvider(cache, host),
    new PypiLicenseProvider(cache, host),
    new EmelaLicenseProvider(cache, host),
  ];
}

/** The first provider that can handle this document, if any */
export function findProvider(
  providers: readonly LicenseProvider[],
  document: TextDocumentLike
): LicenseProvider | undefined {
  return providers.find((provider) => provider.isEnabled() && provider.supports(document));
}
