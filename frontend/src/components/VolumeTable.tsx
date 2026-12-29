import { useTranslation } from 'react-i18next';
import React from 'react';
import { Link } from 'react-router-dom';
import type { VolumeSummary } from '../types';
import { volumeCoordinates } from '../utils/volumeCoordinates';
import { workPath } from '../utils/paths';
import { ReadLaterButton } from './ReadLaterButton';
import './VolumeTable.css';

interface Props {
  volumes: VolumeSummary[];
}

export const VolumeTable: React.FC<Props> = ({ volumes }) => {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language);
  return (
    <table className="volume-table">
      <thead>
        <tr>
          <th scope="col">{t('edition.table.volume')}</th>
          <th scope="col">{t('edition.table.title')}</th>
          <th scope="col" className="volume-table-num">
            {t('edition.table.pages')}
          </th>
          <th scope="col" className="volume-table-num">
            {t('edition.table.works')}
          </th>
        </tr>
      </thead>
      <tbody>
        {volumes.map((volume) => (
          <tr key={volume.id}>
            <td className="volume-table-coord">{volumeCoordinates(volume, t)}</td>
            <td className="volume-table-title">
              <Link to={workPath(volume)}>{volume.title}</Link>
              <ReadLaterButton
                target={{ kind: 'work', id: volume.id }}
                title={[volume.title, volumeCoordinates(volume, t)].filter(Boolean).join(' · ')}
                compact="icon"
              />
            </td>
            <td className="volume-table-num">{number.format(volume.pages_total)}</td>
            <td className="volume-table-num">{number.format(volume.chapters_total)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};
