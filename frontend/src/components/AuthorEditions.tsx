import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useEditionVolumes } from '../hooks/useEditionVolumes';
import type { AuthorEditionProfile } from '../services/site';
import type { AuthorEdition } from '../types';
import { editionPath } from '../utils/paths';
import { AuthorListingStatus } from './AuthorFilters';
import { VolumeContents } from './VolumeContents';

function AuthorEditionVolumes({
  editionId,
  profile,
}: {
  editionId: number;
  profile?: AuthorEditionProfile;
}) {
  const { t } = useTranslation();
  const { volumes, failed, retry } = useEditionVolumes(editionId);
  if (!volumes?.length) {
    return (
      <AuthorListingStatus
        error={failed ? t('catalog:author.volumesFailed') : undefined}
        retry={retry}
        loading={t('catalog:author.loadingVolumes')}
        empty={volumes ? t('catalog:author.noVolumes') : ''}
      />
    );
  }
  return <VolumeContents volumes={volumes} labels={profile?.volumes} />;
}

export function AuthorEditions({
  editions,
  profiles,
  worksLink,
}: {
  editions: AuthorEdition[];
  profiles?: ReadonlyMap<string, AuthorEditionProfile>;
  worksLink?: (id: number) => string;
}) {
  const { t } = useTranslation('catalog');
  const [expanded, setExpanded] = useState<number>();
  const single = editions.length === 1;
  return (
    <ul className="author-editions">
      {editions.map((edition) => {
        const profile = profiles?.get(edition.slug);
        const open = single || expanded === edition.id;
        return (
          <li key={edition.id}>
            <div className="author-edition-heading">
              <div>
                <h2 className="author-edition-title">{profile?.title ?? edition.title}</h2>
                {profile?.subtitle && (
                  <div className="author-edition-subtitle">{profile.subtitle}</div>
                )}
              </div>
              <div className="author-edition-actions">
                <Link to={editionPath(edition)}>{t('author.openEdition')}</Link>
                {!single && (
                  <button
                    className="btn btn-secondary btn-sm"
                    type="button"
                    aria-expanded={open}
                    onClick={() => setExpanded(open ? undefined : edition.id)}
                  >
                    {t(open ? 'author.hideVolumes' : 'author.showVolumes')}
                  </button>
                )}
              </div>
            </div>
            {open && <AuthorEditionVolumes editionId={edition.id} profile={profile} />}
            {worksLink && (
              <Link className="author-edition-works" to={worksLink(edition.id)}>
                {t('author.worksInEdition')}
              </Link>
            )}
          </li>
        );
      })}
    </ul>
  );
}
