import { useTranslation } from 'react-i18next';
import { useEffect, useLayoutEffect, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useHashAnchor } from '../hooks/useHashAnchor';
import { setReleaseAvailability, useInstancePage } from '../services/site';
import {
  fetchReleases,
  formatReleaseDate,
  releaseHref,
  type PublicReleaseNote,
} from '../services/releases';
import './Releases.css';

export const Releases: React.FC = () => {
  const { t, i18n } = useTranslation();
  const { hash } = useLocation();
  const [notes, setNotes] = useState<PublicReleaseNote[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const useLegacy = notes?.length === 0;
  const legacy = useInstancePage('releases', useLegacy);
  useDocumentTitle(t('footer.releases'));
  useHashAnchor(useLegacy ? legacy.html : notes);

  useEffect(() => {
    const controller = new AbortController();
    void fetchReleases(undefined, controller.signal).then(
      (result) => {
        if (controller.signal.aborted) return;
        setNotes(result);
        setReleaseAvailability(result.length > 0);
      },
      () => {
        if (!controller.signal.aborted) setFailed(true);
      },
    );
    return () => controller.abort();
  }, [attempt]);

  useLayoutEffect(() => {
    if (!hash) window.scrollTo(0, 0);
  }, [hash]);

  if (useLegacy && legacy.status === 'missing') return <Navigate to="/" replace />;

  return (
    <div className="releases">
      <h1>{t('footer.releases')}</h1>
      {failed ? (
        <div>
          <p role="alert">{t('updates.loadFailed')}</p>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              setFailed(false);
              setAttempt(attempt + 1);
            }}
          >
            {t('language.retry')}
          </button>
        </div>
      ) : !notes || (useLegacy && legacy.status === 'loading') ? (
        <p role="status">{t('updates.loading')}</p>
      ) : useLegacy ? (
        <div dangerouslySetInnerHTML={{ __html: legacy.html ?? '' }} />
      ) : (
        notes.map((note) => (
          <article key={note.slug} id={note.slug} tabIndex={-1}>
            <Link to={releaseHref(note.slug)}>
              <time dateTime={note.published_on}>
                {formatReleaseDate(note.published_on, i18n.language)}
              </time>
            </Link>
            <h2>{note.title}</h2>
            <div className="release-note-body" dangerouslySetInnerHTML={{ __html: note.html }} />
          </article>
        ))
      )}
    </div>
  );
};
