import { corpusLanguageTag } from '../utils/corpusLanguage';
import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { TranslationScopeFields } from '../components/TranslationScopeFields';
import {
  translationsApi,
  type Place,
  type TranslatedChapter,
  type TranslationDetail,
} from '../services/translations';
import type { Work } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { printedFolio } from '../utils/folio';
import { translatedPagePath } from '../utils/translationPaths';

type Props = { work: Work; translation: TranslationDetail; reload: () => void };

export function TranslationPagePicker({
  work,
  translation,
  initial,
}: Omit<Props, 'reload'> & { initial: Place }) {
  const { t } = useTranslation('translations');
  const [selected, setSelected] = useState(initial);
  const [numbers, setNumbers] = useState<number[]>();
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController>();
  useEffect(
    () => () => {
      active.current?.abort();
      active.current = undefined;
    },
    [],
  );

  const chapters = (translation.chapters ?? []).map((chapter) => ({
    id: chapter.id,
    label: `${'— '.repeat(chapter.depth)}${t('chapterSpan', { title: chapter.title || chapter.original_title, from: chapter.from, to: chapter.to })}`,
  }));

  async function selectPages(event: FormEvent) {
    event.preventDefault();
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNumbers(undefined);
    setFailure(undefined);
    try {
      const { data } = await translationsApi.scope(
        work.id,
        translation.id,
        { chapter: selected.chapter_id, from: selected.from, to: selected.to },
        controller.signal,
      );
      if (!controller.signal.aborted) setNumbers(data);
    } catch (e) {
      if (!controller.signal.aborted) setFailure({ cause: e, key: 'scopeFailed' });
    } finally {
      if (active.current === controller) setBusy(false);
    }
  }

  return (
    <section className="translation-panel">
      <h2>{t('pagesForTranslation')}</h2>
      <form className="translation-form" onSubmit={(event) => void selectPages(event)}>
        <fieldset disabled={busy}>
          <TranslationScopeFields
            chapters={chapters}
            value={selected}
            onChange={(value) => {
              setSelected(value);
              setNumbers(undefined);
              setFailure(undefined);
            }}
          />
        </fieldset>
        <button className="btn btn-primary" disabled={busy}>
          {t('choosePages')}
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {numbers?.length === 0 && <p role="status">{t('emptyRange')}</p>}
      {!!numbers?.length && (
        <p className="translation-page-links">
          {numbers.map((page) => (
            <Link
              key={page}
              to={translatedPagePath(work, translation.id, page, selected.chapter_id)}
            >
              {t('folio', { page: printedFolio(page, work) ?? page })}
            </Link>
          ))}
        </p>
      )}
    </section>
  );
}

function TitleEditor({
  work,
  translation,
  chapter,
  reload,
}: Props & { chapter: TranslatedChapter }) {
  const { t } = useTranslation('translations');
  const [title, setTitle] = useState(chapter.title);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved'>('ready');

  async function save(event: FormEvent) {
    event.preventDefault();
    setStatus('saving');
    setFailure(undefined);
    try {
      await translationsApi.saveTitle(work.id, translation.id, chapter, title);
      setStatus('saved');
      reload();
    } catch (e) {
      setStatus('ready');
      setFailure({ cause: e, key: 'saveTitleFailed' });
    }
  }

  return (
    <details className="translation-title-edit">
      <summary>{t('editTitle')}</summary>
      <form className="translation-form" onSubmit={(event) => void save(event)}>
        <p>{chapter.original_title}</p>
        <label>
          {t('translatedTitle')}
          <input
            required
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              setStatus('ready');
            }}
          />
        </label>
        <button className="btn btn-secondary btn-sm" disabled={status === 'saving'}>
          {t('save')}
        </button>
        {error && <p role="alert">{error}</p>}
        {status === 'saved' && <p role="status">{t('titleSaved')}</p>}
      </form>
    </details>
  );
}

export function TranslationContents({
  work,
  translation,
  reload,
  editable,
}: Props & { editable: boolean }) {
  const { t } = useTranslation('translations');
  const pages = translation.pages ?? [];
  const chapters = translation.chapters ?? [];
  return (
    <section className="translation-panel">
      <h2>{t('contents')}</h2>
      {chapters.some((c) => c.first_page !== undefined) || editable ? (
        <ul className="translation-toc">
          {chapters
            .filter((c) => c.first_page !== undefined)
            .map((chapter) => {
              const covered = pages.filter(
                ({ number }) => number >= chapter.from && number <= chapter.to,
              );
              const title =
                chapter.title ||
                chapter.original_title ||
                t('capitalFolioRange', { from: chapter.from, to: chapter.to });
              return (
                <li key={chapter.id} style={{ marginInlineStart: `${chapter.depth * 1.25}rem` }}>
                  <Link
                    to={translatedPagePath(work, translation.id, chapter.first_page!, chapter.id)}
                    lang={corpusLanguageTag(chapter.title ? translation.language : work.language)}
                  >
                    {title}
                  </Link>
                  {editable && (
                    <span>
                      {' '}
                      {t('coveredPages', {
                        covered: covered.length,
                        total: chapter.to - chapter.from + 1,
                      })}
                    </span>
                  )}
                  {chapter.stale && <span> {t('originalTitleChanged')}</span>}
                  {editable && (
                    <TitleEditor
                      work={work}
                      translation={translation}
                      chapter={chapter}
                      reload={reload}
                    />
                  )}
                </li>
              );
            })}
        </ul>
      ) : null}
      {pages.length > 0 ? (
        <div className="translation-page-links" aria-label={t('translationPages')}>
          {pages.map(({ number, stale, reviewed }) => (
            <Link key={number} to={translatedPagePath(work, translation.id, number)}>
              {t('folio', { page: printedFolio(number, work) ?? number })}
              {stale ? t('staleTag') : !reviewed ? t('draftTag') : ''}
            </Link>
          ))}
        </div>
      ) : (
        <p>{t('noPages')}</p>
      )}
    </section>
  );
}
