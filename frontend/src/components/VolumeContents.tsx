import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { VolumeSummary } from '../types';
import { workPath } from '../utils/paths';
import { shownVolumeNumber } from '../utils/shownVolume';
import { volumeContentsName, volumeLabel } from '../utils/volumeLabel';
import { ReadLaterButton } from './ReadLaterButton';
import './VolumeContents.css';

export function VolumeContents({
  volumes,
  labels,
  showReadLater,
}: {
  volumes: VolumeSummary[];
  labels?: ReadonlyMap<string, string>;
  showReadLater?: boolean;
}) {
  const { t } = useTranslation();
  const rows = Math.ceil(volumes.length / 2);
  return (
    <ul
      className="volume-contents"
      aria-label={t('catalog:edition.contents')}
      style={{ '--volume-rows': rows } as CSSProperties}
    >
      {volumes.map((volume, index) => {
        const numbered = shownVolumeNumber(volume) !== undefined;
        const name = volumeContentsName(volume, t);
        const label =
          numbered && ((volume.slug && labels?.get(volume.slug)) || volumeLabel(volume, t));
        return (
          <li
            key={volume.id}
            className={index === rows ? 'volume-contents-second-column' : undefined}
          >
            <Link
              className={
                label ? 'volume-contents-link volume-contents-numbered' : 'volume-contents-link'
              }
              to={workPath(volume)}
            >
              <span className={numbered ? 'volume-contents-number' : undefined}>{name}</span>
              {label && (
                <>
                  {' '}
                  <span>{label}</span>
                </>
              )}
            </Link>
            {showReadLater && (
              <ReadLaterButton
                target={{ kind: 'work', id: volume.id }}
                title={name}
                compact="icon"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
