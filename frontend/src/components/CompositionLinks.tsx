import { useTranslation } from 'react-i18next';
import { TranslationScope } from '../i18n/TranslationScope';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  availableForParallel,
  compositionPath,
  compositionsApi,
  type Composition,
} from '../services/compositions';
import type { Chapter, Work } from '../types';
import { apiErrorStatus } from '../utils/apiError';
import { CompositionPublications, CompositionReference } from './CompositionPublications';
import { canLinkPublication } from '../utils/chapterAddress';
import { chapterPath } from '../utils/paths';
import { CompositionEditor } from './CompositionEditor';
import { OtherEditions } from './OtherEditions';

export function CompositionLinks({
  work,
  chapter,
  editable,
}: {
  work: Work;
  chapter: Chapter;
  editable: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const returnTo = chapterPath(work, chapter);
  const [editorAddress, setEditorAddress] = useState<string>();
  const [card, setCard] = useState<Composition | null>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void compositionsApi.byChapter(work.id, chapter.id, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setCard(data);
      },
      (err: unknown) => {
        if (!controller.signal.aborted && (editable || apiErrorStatus(err) !== 404))
          setFailed(true);
      },
    );
    return () => controller.abort();
  }, [work.id, chapter.id, editable, attempt]);

  const others =
    card?.publications.filter(({ publication }) => publication.id !== chapter.id) ?? [];
  const legacy =
    !chapter.is_apparatus && (work.journal_issue ? chapter.article_kind : chapter.type === 'story');
  const canCreate = editable && card === null && canLinkPublication(work, chapter);
  return (
    <>
      {card && (
        <TranslationScope namespace="compositions">
          <section className="other-editions" aria-label={t('chapterComposition.label')}>
            <CompositionReference card={card} state={{ returnTo }} />
            {others.length > 0 && (
              <>
                <h2>{t('chapterComposition.otherPublications')}</h2>
                <CompositionPublications
                  publications={others}
                  versions={card.versions}
                  compare={
                    card.publications.some(
                      (member) =>
                        member.publication.id === chapter.id && availableForParallel(member),
                    )
                      ? { id: card.id, from: chapter.id }
                      : undefined
                  }
                />
              </>
            )}
            {editable && (
              <Link to={compositionPath(card.id)} state={{ edit: true, returnTo }}>
                {t('chapterComposition.edit')}
              </Link>
            )}
          </section>
        </TranslationScope>
      )}
      {failed && (
        <p role="status">
          {t('chapterComposition.loadFailed')}{' '}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          >
            {t('language.retry')}
          </button>
        </p>
      )}
      {legacy && (
        <OtherEditions
          work={work.id}
          chapter={chapter.id}
          editable={editable}
          shownIds={others.map(({ publication }) => publication.id)}
          onFromPair={canCreate && editorAddress === undefined ? setEditorAddress : undefined}
        />
      )}
      {canCreate &&
        (editorAddress === undefined ? (
          <div className="catalog-controls">
            <Link
              className="btn btn-secondary btn-sm"
              to={`/compositions/new?work_id=${work.id}&chapter_id=${chapter.id}`}
            >
              {t('chapterComposition.add')}
            </Link>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setEditorAddress('')}
            >
              {t('chapterComposition.link')}
            </button>
          </div>
        ) : (
          <TranslationScope namespace="compositions">
            <CompositionEditor
              source={{ work, chapter }}
              initialAddress={editorAddress}
              returnTo={returnTo}
              onCancel={() => setEditorAddress(undefined)}
              onSaved={(id) => void navigate(compositionPath(id), { state: { returnTo } })}
            />
          </TranslationScope>
        ))}
    </>
  );
}
