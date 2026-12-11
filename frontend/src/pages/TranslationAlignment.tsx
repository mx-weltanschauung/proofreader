import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { TranslationScopeFields, type ChapterChoice } from '../components/TranslationScopeFields';
import { chaptersApi, worksApi } from '../services/api';
import { translationsApi, type Place, type TranslationDetail } from '../services/translations';
import type { Chapter, Work } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { alignedPath } from '../utils/translationPaths';
import { workPath } from '../utils/paths';

function chapterChoices(tree: Chapter[], depth = 0): ChapterChoice[] {
  return tree.flatMap((c) => [
    {
      id: c.id,
      label: `${'— '.repeat(depth)}${c.title || c.id} · с. ${c.start_page}–${c.end_page}`,
    },
    ...chapterChoices(c.children ?? [], depth + 1),
  ]);
}

function label(place: Place, chapters: ChapterChoice[]) {
  return (
    chapters.find((c) => c.id === place.chapter_id)?.label ??
    (place.from === place.to ? `с. ${place.from}` : `с. ${place.from}–${place.to}`)
  );
}

export function TranslationAlignment({
  work,
  translation,
  initial,
  reload,
  editable,
}: {
  work: Work;
  translation: TranslationDetail;
  initial: Place;
  reload: () => void;
  editable: boolean;
}) {
  const targetID = translation.target_work_id!;
  const [targetWork, setTargetWork] = useState<Work>();
  const [sourceChapters, setSourceChapters] = useState<ChapterChoice[]>([]);
  const [targetChapters, setTargetChapters] = useState<ChapterChoice[]>([]);
  const [source, setSource] = useState(initial);
  const [target, setTarget] = useState<Place>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    Promise.all([worksApi.get(targetID), chaptersApi.list(work.id), chaptersApi.list(targetID)])
      .then(([book, source, target]) => {
        if (!active) return;
        setTargetWork(book.data);
        setSourceChapters(chapterChoices(source.data ?? []));
        setTargetChapters(chapterChoices(target.data ?? []));
      })
      .catch((e: unknown) => {
        if (active) setError(apiErrorMessage(e, 'Не удалось загрузить издания'));
      });
    return () => {
      active = false;
    };
  }, [work.id, targetID]);

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Не удалось сохранить соответствие'));
    } finally {
      setBusy(false);
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    void change(() => translationsApi.addAlignment(work.id, translation.id, source, target));
  }

  return (
    <section className="translation-panel">
      <h2>Соответствия</h2>
      <Link to={workPath(targetWork ?? { id: targetID })}>Оглавление переводного издания</Link>
      {translation.alignments?.length ? (
        <ul>
          {translation.alignments.map((entry) => (
            <li key={entry.id}>
              <Link to={alignedPath(work, entry.source)}>
                {label(entry.source, sourceChapters)}
              </Link>
              {' ↔ '}
              <Link to={alignedPath(targetWork ?? { id: targetID }, entry.target)}>
                {label(entry.target, targetChapters)}
              </Link>
              {' · '}
              {editable && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy}
                  onClick={() =>
                    void change(() =>
                      translationsApi.deleteAlignment(work.id, translation.id, entry.id),
                    )
                  }
                >
                  Удалить соответствие
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>Добавьте первое соответствие между изданиями.</p>
      )}
      {editable && (
        <form className="translation-form" onSubmit={add}>
          <fieldset>
            <legend>Оригинал</legend>
            <TranslationScopeFields chapters={sourceChapters} value={source} onChange={setSource} />
          </fieldset>
          <fieldset>
            <legend>Перевод</legend>
            <TranslationScopeFields chapters={targetChapters} value={target} onChange={setTarget} />
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <button className="btn btn-primary" disabled={busy || !targetWork}>
            Связать места
          </button>
        </form>
      )}
    </section>
  );
}
