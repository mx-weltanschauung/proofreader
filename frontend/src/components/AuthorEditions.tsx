import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useEditionVolumes } from '../hooks/useEditionVolumes';
import type { AuthorEditionProfile } from '../services/site';
import type { AuthorEdition } from '../types';
import { editionPath, workPath } from '../utils/paths';
import { shownVolumeNumber } from '../utils/shownVolume';
import { authorVolumeName, volumeLabel } from '../utils/volumeLabel';
import { AuthorListingStatus } from './AuthorFilters';

function VolumeContents({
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
  const rows = Math.ceil(volumes.length / 2);
  return (
    <ul className="author-volumes" style={{ '--volume-rows': rows } as CSSProperties}>
      {volumes.map((volume, index) => {
        const numbered = shownVolumeNumber(volume) !== undefined;
        const name = authorVolumeName(volume, t);
        const label =
          numbered &&
          ((volume.slug && profile?.volumes.get(volume.slug)) || volumeLabel(volume, t));
        return (
          <li
            key={volume.id}
            className={index === rows ? 'author-volume-second-column' : undefined}
          >
            <Link
              className={label ? 'author-volume author-volume-numbered' : 'author-volume'}
              to={workPath(volume)}
            >
              <span className={numbered ? 'author-volume-number' : undefined}>{name}</span>
              {label && (
                <>
                  {' '}
                  <span>{label}</span>
                </>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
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
            {open && <VolumeContents editionId={edition.id} profile={profile} />}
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
