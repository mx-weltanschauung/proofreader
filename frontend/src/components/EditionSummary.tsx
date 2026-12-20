import { useTranslation } from 'react-i18next';
import React from 'react';
import { Link } from 'react-router-dom';
import type { Edition, VolumeSummary } from '../types';
import { editionCaption } from '../utils/editionCaption';
import './EditionSummary.css';

interface Props {
  edition: Edition;
  volumes: VolumeSummary[];
  /** Задан — заглавие становится ссылкой (главная); нет — остаётся заголовком. */
  titleHref?: string;
  /**
   * Уровень заголовка. На странице собрания оно одно и заглавие — h1; на
   * главной полка стоит под заголовком раздела (h2), и её заглавие — h3.
   */
  level?: 'h1' | 'h2' | 'h3';
  /** Заглавие для показа вместо полного — короткое, под своим разделом главной. */
  title?: string;
}

export const EditionSummary: React.FC<Props> = ({
  edition,
  volumes,
  titleHref,
  level = 'h1',
  title,
}) => {
  const { t } = useTranslation();
  const Heading = level;

  return (
    <header className="edition-summary">
      <Heading className="edition-summary-title">
        {titleHref ? (
          <Link to={titleHref}>{title ?? edition.title}</Link>
        ) : (
          (title ?? edition.title)
        )}
      </Heading>

      {edition.description && <p className="edition-summary-description">{edition.description}</p>}

      {/* Три факта одной фразой: сколько томов из скольких, сколько страниц,
          какой пришёл последним. Прежде счётчик стоял здесь, а «последний
          загруженный — т. 11» — в подвале полки, у правого края страницы, в
          девяти сотнях пикселей от всего, к чему относится. */}
      <p className="edition-summary-counts">
        {editionCaption(volumes, edition.volumes_planned, t)}
      </p>
    </header>
  );
};
