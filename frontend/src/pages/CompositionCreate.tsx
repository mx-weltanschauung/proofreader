import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CompositionEditor } from '../components/CompositionEditor';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { personsApi } from '../services/api';
import {
  compositionPath,
  loadCompositionSource,
  type CompositionAuthor,
} from '../services/compositions';
import { apiErrorMessage } from '../utils/apiError';
import { canLinkPublication } from '../utils/chapterAddress';
import { chapterPath } from '../utils/paths';
import './Search.css';

const catalog = '/catalog?mode=compositions';

function queryID(params: URLSearchParams, name: string) {
  const value = params.get(name);
  if (value === null) return undefined;
  const id = Number(value);
  return /^\d+$/.test(value) && Number.isSafeInteger(id) && id > 0 ? id : 0;
}

type Prefill = {
  source?: Awaited<ReturnType<typeof loadCompositionSource>>;
  author?: CompositionAuthor;
};

function CreateForm({
  personId,
  workId,
  chapterId,
}: {
  personId?: number;
  workId?: number;
  chapterId?: number;
}) {
  const { t } = useTranslation('compositions');
  const navigate = useNavigate();
  const [prefill, setPrefill] = useState<Prefill | null>(personId || workId ? null : {});
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  useEffect(() => {
    if (!personId && !workId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    void Promise.all([
      workId && chapterId ? loadCompositionSource(workId, chapterId, signal) : undefined,
      personId
        ? personsApi.byId(personId, signal).then(({ data }) => {
            if (data.id !== personId) throw new Error('Author response did not match requested ID');
            return data;
          })
        : undefined,
    ]).then(
      ([source, author]) => {
        if (signal.aborted) return;
        if (source && !source.card && !canLinkPublication(source.work, source.chapter)) {
          setFailure({ key: 'create.ineligible' });
        } else {
          setPrefill({ source, author });
        }
      },
      (err: unknown) => {
        if (!signal.aborted) setFailure({ cause: err, key: 'create.loadFailed' });
      },
    );
    return () => controller.abort();
  }, [personId, workId, chapterId]);

  if (error) return <p role="alert">{error}</p>;
  if (!prefill) return <p role="status">{t('create.loading')}</p>;
  const source = prefill.source;
  if (source?.card)
    return (
      <p>
        {t('create.hasRecord')}{' '}
        <Link to={compositionPath(source.card.id)}>{source.card.title}</Link>
      </p>
    );
  const returnTo = source ? chapterPath(source.work, source.chapter) : catalog;
  return (
    <CompositionEditor
      bibliographyMode
      source={source}
      initialAuthor={prefill.author}
      returnTo={returnTo}
      onCancel={() => void navigate(returnTo)}
      onSaved={(id) => void navigate(compositionPath(id), { replace: true, state: { returnTo } })}
    />
  );
}

export function CompositionCreate() {
  const { t } = useTranslation('compositions');
  const [params] = useSearchParams();
  const personId = queryID(params, 'person_id');
  const workId = queryID(params, 'work_id');
  const chapterId = queryID(params, 'chapter_id');
  useDocumentTitle(t('create.heading'));
  return (
    <div className="search-container">
      <Link to={catalog}>{t('create.catalog')}</Link>
      <h1>{t('create.heading')}</h1>
      {personId === 0 ||
      workId === 0 ||
      chapterId === 0 ||
      (workId === undefined) !== (chapterId === undefined) ? (
        <p role="alert">{t('create.checkAddress')}</p>
      ) : (
        <CreateForm
          key={params.toString()}
          personId={personId}
          workId={workId}
          chapterId={chapterId}
        />
      )}
    </div>
  );
}
