import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { canEdit, useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { worksApi } from '../services/api';
import { translationsApi, type TranslationDetail, type Place } from '../services/translations';
import type { Work } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { numericId, workPath } from '../utils/paths';
import { translationLanguage } from '../utils/translationPaths';
import { TranslatedPage } from './TranslatedPage';
import { TranslationAlignment } from './TranslationAlignment';
import { TranslationContents, TranslationPagePicker } from './TranslationContents';
import { NewTranslation, TranslationSettings } from './TranslationSettings';
import './TranslationView.css';

export function TranslationView() {
  const { workId, translationId } = useParams();
  const user = useAuth((state) => state.user);
  const editable = canEdit(user);
  const work = numericId(workId);
  const id = translationId === 'new' ? 'new' : numericId(translationId);
  if (!work || !id || (id === 'new' && !editable)) return <p>Перевод не найден</p>;
  return (
    <TranslationScreen
      key={`${work}/${id}/${user?.id ?? ''}/${user?.role ?? ''}`}
      workId={work}
      id={id}
      editable={editable}
    />
  );
}

function TranslationScreen({
  workId,
  id,
  editable,
}: {
  workId: number;
  id: number | 'new';
  editable: boolean;
}) {
  const [params] = useSearchParams();
  const [work, setWork] = useState<Work>();
  const [translation, setTranslation] = useState<TranslationDetail>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((value) => value + 1);
  const page = params.get('page');
  const chapter = params.get('chapter');
  useDocumentTitle(translation?.title ?? (id === 'new' ? 'Добавить перевод' : null));

  useEffect(() => {
    let active = true;
    worksApi
      .get(workId)
      .then(({ data }) => {
        if (active) setWork(data);
      })
      .catch((e: unknown) => {
        if (active) setError(apiErrorMessage(e, 'Том не найден'));
      });
    return () => {
      active = false;
    };
  }, [workId]);

  useEffect(() => {
    if (id === 'new') return;
    const controller = new AbortController();
    translationsApi
      .detail(workId, id, controller.signal)
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setTranslation(data);
          setError('');
        }
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          setTranslation(undefined);
          setError(apiErrorMessage(e, 'Перевод не найден'));
        }
      });
    return () => controller.abort();
  }, [workId, id, revision]);

  if (error)
    return (
      <p role="alert" className="error-state">
        {error}
      </p>
    );
  if (!work || (id !== 'new' && !translation)) return <p role="status">Загрузка перевода…</p>;
  if (id === 'new')
    return (
      <div className="translation-view">
        <NewTranslation work={work} params={params} />
      </div>
    );
  if (!translation) return null;
  const credits = [
    translationLanguage(translation.language),
    translation.translator,
    translation.credit,
    !translation.published && 'Черновик',
  ]
    .filter(Boolean)
    .join(' · ');
  const number = page !== null && /^-?\d+$/.test(page) ? Number(page) : undefined;
  const chapterId = numericId(chapter ?? undefined) ?? undefined;
  if (!translation.target_work_id && number !== undefined) {
    return (
      <TranslatedPage
        key={number}
        work={work}
        translation={translation}
        number={number}
        chapter={chapterId}
        credits={credits}
        editable={editable}
        onSaved={reload}
      />
    );
  }
  const initial = scopeFromQuery(params);

  return (
    <div className="translation-view">
      <Link to={workPath(work)}>← {work.title}</Link>
      <header>
        <h1 lang={translation.language}>{translation.title}</h1>
        <p>{credits}</p>
      </header>
      {translation.target_work_id ? (
        <>
          {editable && (
            <TranslationSettings work={work} translation={translation} reload={reload} />
          )}
          <TranslationAlignment
            work={work}
            translation={translation}
            initial={initial}
            reload={reload}
            editable={editable}
          />
        </>
      ) : (
        <>
          {editable && (
            <>
              <TranslationSettings work={work} translation={translation} reload={reload} />
              <TranslationPagePicker work={work} translation={translation} initial={initial} />
            </>
          )}
          <TranslationContents
            work={work}
            translation={translation}
            reload={reload}
            editable={editable}
          />
        </>
      )}
    </div>
  );
}

function scopeFromQuery(params: URLSearchParams): Place {
  const read = (key: string) => {
    const value = params.get(key);
    return value !== null && /^-?\d+$/.test(value) ? Number(value) : undefined;
  };
  return { chapter_id: read('chapter'), from: read('from'), to: read('to') };
}
