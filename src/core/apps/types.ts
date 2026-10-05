/** `brainos.json` at the root of an app's repository. */
export interface AppManifest {
  /** The plugin API version the app was built for. */
  sdk: 1;
  id: string;
  name: string;
  /** Path of the prebuilt bundle inside the repository. */
  entry: string;
  description?: string;
  version?: string;
  accent?: string;
  /** SVG markup. Untrusted: show it with `iconSrc`, never inline. */
  icon?: string;
  /** Shown to the user before installing; not enforced. */
  permissions?: string[];
}

/** Exactly which code an app is: a repository at one commit. */
export interface AppSource {
  /** `owner/name` on GitHub. */
  repo: string;
  sha: string;
}

export interface StoredApp {
  manifest: AppManifest;
  source: AppSource;
}

/** An entry in the official index: a repository at the commit that was reviewed. */
export interface BackedApp extends AppSource {
  id: string;
  name: string;
  description: string;
}

/** A repository carrying the community topic, as GitHub's search describes it. */
export interface CommunityRepo {
  repo: string;
  description: string;
  stars: number;
}
