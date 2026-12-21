import type { CatalogVersion } from '../types';

export function catalogVersion({
  publication_revision,
  text_version,
  published_version,
  draft_version,
}: CatalogVersion): CatalogVersion {
  return { publication_revision, text_version, published_version, draft_version };
}

export function sameCatalogVersion(a: CatalogVersion, b: CatalogVersion) {
  return (
    a.publication_revision === b.publication_revision &&
    a.text_version === b.text_version &&
    a.published_version === b.published_version &&
    a.draft_version === b.draft_version
  );
}
