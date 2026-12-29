import React from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import { useHasReleases, useLegal, useSite } from '../services/site';
import { PROOFREADER_REPOSITORY } from '../utils/proofreaderRepository';
import './Footer.css';

export const Footer: React.FC = () => {
  const { t } = useTranslation();
  const currentYear = new Date().getFullYear();
  const location = useLocation();
  // Имя, описание и ссылки подвала — свойство экземпляра (GET /api/site):
  // пустая ссылка — нет строки, а не ссылка в никуда.
  const { siteName, siteDescription, supportUrl, channelUrl, mastodonUrl, ageRating } = useSite();
  const age = /^(\d+)\+$/.exec(ageRating)?.[1];
  const ageLabel = age ? t('footer.age', { age }) : ageRating;
  const hasLegal = useLegal().status === 'ready';
  const hasReleases = useHasReleases();

  // Форма показывает «Вернуться к чтению» и кладёт этот путь в письмо: без
  // него владелец получит «на 412-й опечатка» и не узнает, в каком томе.
  const here = location.pathname + location.search;
  const feedbackHref = location.pathname.startsWith('/feedback')
    ? '/feedback'
    : `/feedback?from=${encodeURIComponent(here)}`;

  return (
    <footer className="site-footer">
      <div className="footer-content">
        <div className="footer-column">
          <h2 className="footer-heading">{siteName}</h2>
          <p className="footer-about">{siteDescription}</p>
          <Link to="/help#about">{t('footer.about')}</Link>
          {hasReleases && <Link to="/releases">{t('footer.releases')}</Link>}
          <Link to="/help">{t('footer.help')}</Link>
          {hasLegal && <Link to="/legal">{t('footer.legal')}</Link>}
          {supportUrl && (
            <a href={supportUrl} target="_blank" rel="noopener noreferrer">
              {t('footer.support')}
            </a>
          )}
        </div>

        <div className="footer-column">
          <h2 className="footer-heading">{t('footer.catalog')}</h2>
          <Link to="/">{t('footer.volumes')}</Link>
          <Link to="/concepts">{t('nav.index')}</Link>
          <Link to="/collections">{t('nav.collections')}</Link>
          <Link to="/help#offline">{t('footer.offline', { siteName })}</Link>
        </div>

        <div className="footer-column">
          <h2 className="footer-heading">{t('footer.contacts')}</h2>
          {channelUrl && (
            <a href={channelUrl} target="_blank" rel="noopener noreferrer">
              {/t\.me\//.test(channelUrl) ? t('footer.telegram') : t('footer.news')}
            </a>
          )}
          {mastodonUrl && (
            <a href={mastodonUrl} target="_blank" rel="me noopener noreferrer">
              Mastodon
            </a>
          )}
          <a href={PROOFREADER_REPOSITORY} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
          <Link to={feedbackHref}>{t('footer.feedback')}</Link>
        </div>
      </div>

      <div className="footer-bottom">
        {/* Маркировка добровольная: 436-ФЗ выводит из-под себя научную продукцию
            и продукцию значительной культурной ценности, а читальня не СМИ.
            Знак ведёт на разъяснение — иначе он немая наклейка.

            Стоит слева намеренно. Справа внизу висит .scroll-dock (position:
            fixed, bottom/inset-inline-end 1.5rem, z-index 90) и накрывал знак
            собой. Отступом справа это не лечится: у дока max-width 16rem и
            ширина зависит от подписи. */}
        {ageRating &&
          (hasLegal ? (
            <Link to="/legal#age" className="age-badge" aria-label={ageLabel}>
              {ageRating}
            </Link>
          ) : (
            <span className="age-badge" aria-label={ageLabel}>
              {ageRating}
            </span>
          ))}
        <p>{t('footer.copyright', { year: currentYear, siteName })}</p>
        {/* Неприметная дверь для сотрудников: вход по почте — рядом с
            читательским /join её не место, чтобы «набрал и уже зарегистрирован»
            не соседствовало с формой, где опечатка в адресе — отказ. */}
        <Link to="/login" className="footer-staff-link">
          {t('footer.staffLogin')}
        </Link>
      </div>
    </footer>
  );
};
