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
  const navigate = useNavigate();
  const [prefill, setPrefill] = useState<Prefill | null>(personId || workId ? null : {});
  const [error, setError] = useState('');
  useEffect(() => {
    if (!personId && !workId) return;
    const controller = new AbortController();
    const signal = controller.signal;
    void Promise.all([
      workId && chapterId ? loadCompositionSource(workId, chapterId, signal) : undefined,
      personId
        ? personsApi.byId(personId, signal).then(({ data }) => {
            if (data.id !== personId) throw new Error('Автор не найден');
            return data;
          })
        : undefined,
    ]).then(
      ([source, author]) => {
        if (signal.aborted) return;
        if (source && !source.card && !canLinkPublication(source.work, source.chapter)) {
          setError('Эта глава закрыта или не подходит для привязки');
        } else {
          setPrefill({ source, author });
        }
      },
      (err: unknown) => {
        if (!signal.aborted)
          setError(apiErrorMessage(err, 'Не удалось загрузить автора или главу'));
      },
    );
    return () => controller.abort();
  }, [personId, workId, chapterId]);

  if (error) return <p role="alert">{error}</p>;
  if (!prefill) return <p role="status">Загружаем данные…</p>;
  const source = prefill.source;
  if (source?.card)
    return (
      <p>
        Глава уже входит в&nbsp;карточку{' '}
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
  const [params] = useSearchParams();
  const personId = queryID(params, 'person_id');
  const workId = queryID(params, 'work_id');
  const chapterId = queryID(params, 'chapter_id');
  useDocumentTitle('Добавить произведение');
  return (
    <div className="search-container">
      <Link to={catalog}>Каталог произведений</Link>
      <h1>Добавить произведение</h1>
      {personId === 0 ||
      workId === 0 ||
      chapterId === 0 ||
      (workId === undefined) !== (chapterId === undefined) ? (
        <p role="alert">Проверьте адрес автора и&nbsp;главы</p>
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
