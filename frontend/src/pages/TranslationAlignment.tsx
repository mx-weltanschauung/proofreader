import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { TranslationScopeFields, type ChapterChoice } from '../components/TranslationScopeFields';
import { chaptersApi, worksApi } from '../services/api';
import { translationsApi, type Place, type TranslationDetail } from '../services/translations';
import type { Chapter, Work } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { alignedPath } from '../utils/translationPaths';
import { workPath } from '../utils/paths';

function chapterChoices(tree: Chapter[], t: TFunction, depth = 0): ChapterChoice[] {
  return tree.flatMap((c) => [
    {
      id: c.id,
      label: `${'— '.repeat(depth)}${t('chapterSpan', { title: c.title || c.id, from: c.start_page, to: c.end_page })}`,
    },
    ...chapterChoices(c.children ?? [], t, depth + 1),
  ]);
}

function label(place: Place, chapters: ChapterChoice[], t: TFunction) {
  return (
    chapters.find((c) => c.id === place.chapter_id)?.label ??
    (place.from === place.to
      ? t('folio', { page: place.from })
      : t('folioRange', { from: place.from, to: place.to }))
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
  const { t } = useTranslation('translations');
  const targetID = translation.target_work_id!;
  const [targetWork, setTargetWork] = useState<Work>();
  const [sourceTree, setSourceTree] = useState<Chapter[]>([]);
  const [targetTree, setTargetTree] = useState<Chapter[]>([]);
  const [source, setSource] = useState(initial);
  const [target, setTarget] = useState<Place>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';

  useEffect(() => {
    let active = true;
    Promise.all([worksApi.get(targetID), chaptersApi.list(work.id), chaptersApi.list(targetID)])
      .then(([book, source, target]) => {
        if (!active) return;
        setTargetWork(book.data);
        setSourceTree(source.data ?? []);
        setTargetTree(target.data ?? []);
      })
      .catch((e: unknown) => {
        if (active) setFailure({ cause: e, key: 'loadEditionsFailed' });
      });
    return () => {
      active = false;
    };
  }, [work.id, targetID]);

  async function change(action: () => Promise<unknown>) {
    setBusy(true);
    setFailure(undefined);
    try {
      await action();
      reload();
    } catch (e) {
      setFailure({ cause: e, key: 'saveAlignmentFailed' });
    } finally {
      setBusy(false);
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    void change(() => translationsApi.addAlignment(work.id, translation.id, source, target));
  }

  const sourceChapters = chapterChoices(sourceTree, t);
  const targetChapters = chapterChoices(targetTree, t);

  return (
    <section className="translation-panel">
      <h2>{t('alignments')}</h2>
      <Link to={workPath(targetWork ?? { id: targetID })}>{t('targetContents')}</Link>
      {translation.alignments?.length ? (
        <ul>
          {translation.alignments.map((entry) => (
            <li key={entry.id}>
              <Link to={alignedPath(work, entry.source)}>
                {label(entry.source, sourceChapters, t)}
              </Link>
              {' ↔ '}
              <Link to={alignedPath(targetWork ?? { id: targetID }, entry.target)}>
                {label(entry.target, targetChapters, t)}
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
                  {t('removeAlignment')}
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t('alignmentEmpty')}</p>
      )}
      {editable && (
        <form className="translation-form" onSubmit={add}>
          <fieldset>
            <legend>{t('original')}</legend>
            <TranslationScopeFields chapters={sourceChapters} value={source} onChange={setSource} />
          </fieldset>
          <fieldset>
            <legend>{t('translation')}</legend>
            <TranslationScopeFields chapters={targetChapters} value={target} onChange={setTarget} />
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <button className="btn btn-primary" disabled={busy || !targetWork}>
            {t('linkPlaces')}
          </button>
        </form>
      )}
    </section>
  );
}
