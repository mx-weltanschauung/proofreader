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
  const [selected, setSelected] = useState(initial);
  const [numbers, setNumbers] = useState<number[]>();
  const [error, setError] = useState('');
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
    label: `${'— '.repeat(chapter.depth)}${chapter.title || chapter.original_title} · с. ${chapter.from}–${chapter.to}`,
  }));

  async function selectPages(event: FormEvent) {
    event.preventDefault();
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setNumbers(undefined);
    setError('');
    try {
      const { data } = await translationsApi.scope(
        work.id,
        translation.id,
        { chapter: selected.chapter_id, from: selected.from, to: selected.to },
        controller.signal,
      );
      if (!controller.signal.aborted) setNumbers(data);
    } catch (e) {
      if (!controller.signal.aborted) setError(apiErrorMessage(e, 'Не удалось получить страницы'));
    } finally {
      if (active.current === controller) setBusy(false);
    }
  }

  return (
    <section className="translation-panel">
      <h2>Страницы для перевода</h2>
      <form className="translation-form" onSubmit={(event) => void selectPages(event)}>
        <fieldset disabled={busy}>
          <TranslationScopeFields
            chapters={chapters}
            value={selected}
            onChange={(value) => {
              setSelected(value);
              setNumbers(undefined);
              setError('');
            }}
          />
        </fieldset>
        <button className="btn btn-primary" disabled={busy}>
          Выбрать страницы
        </button>
      </form>
      {error && <p role="alert">{error}</p>}
      {numbers?.length === 0 && <p role="status">В выбранном диапазоне нет страниц с текстом</p>}
      {!!numbers?.length && (
        <p className="translation-page-links">
          {numbers.map((page) => (
            <Link
              key={page}
              to={translatedPagePath(work, translation.id, page, selected.chapter_id)}
            >
              с. {printedFolio(page, work) ?? page}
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
  const [title, setTitle] = useState(chapter.title);
  const [error, setError] = useState('');
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved'>('ready');

  async function save(event: FormEvent) {
    event.preventDefault();
    setStatus('saving');
    setError('');
    try {
      await translationsApi.saveTitle(work.id, translation.id, chapter, title);
      setStatus('saved');
      reload();
    } catch (e) {
      setStatus('ready');
      setError(apiErrorMessage(e, 'Не удалось сохранить заголовок'));
    }
  }

  return (
    <details className="translation-title-edit">
      <summary>Править заголовок</summary>
      <form className="translation-form" onSubmit={(event) => void save(event)}>
        <p>{chapter.original_title}</p>
        <label>
          Заголовок в переводе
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
          Сохранить
        </button>
        {error && <p role="alert">{error}</p>}
        {status === 'saved' && <p role="status">Заголовок сохранён</p>}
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
  const pages = translation.pages ?? [];
  const chapters = translation.chapters ?? [];
  return (
    <section className="translation-panel">
      <h2>Оглавление</h2>
      {chapters.some((c) => c.first_page !== undefined) || editable ? (
        <ul className="translation-toc">
          {chapters
            .filter((c) => c.first_page !== undefined)
            .map((chapter) => {
              const covered = pages.filter(
                ({ number }) => number >= chapter.from && number <= chapter.to,
              );
              const title =
                chapter.title || chapter.original_title || `С. ${chapter.from}–${chapter.to}`;
              return (
                <li key={chapter.id} style={{ marginInlineStart: `${chapter.depth * 1.25}rem` }}>
                  <Link
                    to={translatedPagePath(work, translation.id, chapter.first_page!, chapter.id)}
                    lang={chapter.title ? translation.language : work.language}
                  >
                    {title}
                  </Link>
                  {editable && (
                    <span>
                      {' '}
                      · {covered.length} из {chapter.to - chapter.from + 1} стр.
                    </span>
                  )}
                  {chapter.stale && <span> · Заголовок оригинала изменился</span>}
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
        <div className="translation-page-links" aria-label="Страницы перевода">
          {pages.map(({ number, stale, reviewed }) => (
            <Link key={number} to={translatedPagePath(work, translation.id, number)}>
              с. {printedFolio(number, work) ?? number}
              {stale ? ' · Сверить' : !reviewed ? ' · Черновик' : ''}
            </Link>
          ))}
        </div>
      ) : (
        <p>Страницы перевода появятся здесь после сохранения.</p>
      )}
    </section>
  );
}
