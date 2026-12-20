import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth, canEdit } from '../hooks/useAuth';
import { translationsApi, type Scope, type TranslationLink } from '../services/translations';
import './TranslationLinks.css';
import {
  alignedPath,
  translatedPagePath,
  translationLanguage,
  translationPath,
} from '../utils/translationPaths';

export function TranslationLinks({
  work,
  chapter,
  from,
  to = from,
}: Scope & { work: { id: number; slug?: string } }) {
  const { t, i18n } = useTranslation();
  const user = useAuth((state) => state.user);
  const scopeKey = `${work.id}/${chapter ?? ''}/${from ?? ''}/${to ?? ''}/${user?.id ?? ''}/${user?.role ?? ''}`;
  const [result, setResult] = useState<{ key: string; items: TranslationLink[] }>();
  useEffect(() => {
    const controller = new AbortController();
    translationsApi
      .list(work.id, { chapter, from, to }, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) setResult({ key: scopeKey, items: data });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [scopeKey, work.id, chapter, from, to]);

  const items = result?.key === scopeKey ? result.items : [];
  const editor = canEdit(user);
  if (!items.length && !editor) return null;
  const start = new URLSearchParams();
  if (chapter !== undefined) start.set('chapter', String(chapter));
  if (from !== undefined && to !== undefined) {
    start.set('from', String(from));
    start.set('to', String(to));
  }
  return (
    <nav aria-label={t('reading.translations')} className="translation-links">
      {items.length > 0 && (
        <ul>
          {items.map((item, index) => {
            const url = item.target_work_id
              ? alignedPath({ id: item.work_id }, item.place)
              : item.page !== undefined
                ? translatedPagePath(work, item.id, item.page, chapter)
                : translationPath(work, item.id, item.place ? start : undefined);
            return (
              <li key={`${item.id}/${index}`}>
                <Link to={url}>
                  {t('reading.translationLink', {
                    language: item.original
                      ? t('reading.original')
                      : translationLanguage(item.language, i18n.language),
                    title: item.title,
                  })}
                  {item.target_work_id &&
                    item.place?.from !== undefined &&
                    (item.place.from === item.place.to
                      ? t('reading.translationPage', { page: item.place.from })
                      : t('reading.translationPages', {
                          from: item.place.from,
                          to: item.place.to,
                        }))}
                </Link>
                {item.translator && <span> · {item.translator}</span>}
                {item.credit && <span> · {item.credit}</span>}
                {!item.published && <span> · {t('reading.translationDraft')}</span>}
                {editor && item.target_work_id && (
                  <>
                    {' '}
                    ·{' '}
                    <Link to={translationPath({ id: item.source_work_id }, item.id)}>
                      {t('reading.alignments')}
                    </Link>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editor && (
        <Link to={translationPath(work, 'new', start)}>{t('reading.addTranslation')}</Link>
      )}
    </nav>
  );
}
