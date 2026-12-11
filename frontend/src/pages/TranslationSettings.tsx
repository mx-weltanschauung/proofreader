import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { worksApi } from '../services/api';
import {
  translationsApi,
  type TranslationDetail,
  type TranslationMeta,
} from '../services/translations';
import type { Work } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { numericId, workPath } from '../utils/paths';
import { translationPath } from '../utils/translationPaths';

function CreditsFields({
  meta,
  setMeta,
}: {
  meta: TranslationMeta;
  setMeta: (value: TranslationMeta) => void;
}) {
  return (
    <div className="translation-fields">
      <label>
        Название перевода
        <input
          required
          value={meta.title}
          onChange={(e) => setMeta({ ...meta, title: e.target.value })}
        />
      </label>
      <label>
        Переводчик
        <input
          value={meta.translator}
          onChange={(e) => setMeta({ ...meta, translator: e.target.value })}
        />
      </label>
      <label>
        Источник перевода
        <input value={meta.credit} onChange={(e) => setMeta({ ...meta, credit: e.target.value })} />
      </label>
    </div>
  );
}

export function NewTranslation({ work, params }: { work: Work; params: URLSearchParams }) {
  const navigate = useNavigate();
  const [language, setLanguage] = useState('');
  const [imported, setImported] = useState(false);
  const [targetAddress, setTargetAddress] = useState('');
  const [target, setTarget] = useState<Work>();
  const [meta, setMeta] = useState<TranslationMeta>({
    title: '',
    translator: '',
    credit: '',
    published: false,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function findWork() {
    const candidate = targetAddress.trim();
    const id = numericId(/\/works\/([^/?#]+)/.exec(candidate)?.[1] ?? candidate);
    if (!id || id === work.id) {
      setError('Укажите адрес или номер другого тома');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { data } = await worksApi.get(id);
      setTarget(data);
      setMeta((current) => ({ ...current, title: current.title || data.title }));
      if (data.language) setLanguage(data.language);
    } catch (e) {
      setError(apiErrorMessage(e, 'Том не найден'));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { data } = await translationsApi.create(work.id, {
        title: meta.title,
        translator: meta.translator,
        credit: meta.credit,
        language,
        target_work_id: imported ? target?.id : undefined,
      });
      navigate(translationPath(work, data.id, params), { replace: true });
    } catch (e) {
      setError(apiErrorMessage(e, 'Не удалось создать перевод'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link to={workPath(work)}>← {work.title}</Link>
      <h1>Добавить перевод</h1>
      <form className="translation-form" onSubmit={(event) => void submit(event)}>
        <label>
          Вид перевода
          <select
            value={imported ? 'imported' : 'new'}
            onChange={(e) => setImported(e.target.value === 'imported')}
          >
            <option value="new">Новый перевод</option>
            <option value="imported">Загруженное издание</option>
          </select>
        </label>
        {imported && (
          <div className="translation-fields">
            <label>
              Адрес или номер тома перевода
              <input
                value={targetAddress}
                onChange={(e) => {
                  setTargetAddress(e.target.value);
                  setTarget(undefined);
                }}
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void findWork()}
            >
              Найти том
            </button>
            {target && <Link to={workPath(target)}>{target.title}</Link>}
          </div>
        )}
        <label>
          Язык перевода
          <input
            required
            list="translation-languages"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          />
        </label>
        <datalist id="translation-languages">
          <option value="ru">Русский</option>
          <option value="en">Английский</option>
          <option value="de">Немецкий</option>
          <option value="fr">Французский</option>
          <option value="es">Испанский</option>
          <option value="it">Итальянский</option>
          <option value="pt">Португальский</option>
          <option value="uk">Украинский</option>
          <option value="pl">Польский</option>
        </datalist>
        <CreditsFields meta={meta} setMeta={setMeta} />
        {error && <p role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={busy || (imported && !target)}>
          Создать черновик
        </button>
      </form>
    </>
  );
}

export function TranslationSettings({
  work,
  translation,
  reload,
}: {
  work: Work;
  translation: TranslationDetail;
  reload: () => void;
}) {
  const [meta, setMeta] = useState<TranslationMeta>({
    title: translation.title,
    translator: translation.translator,
    credit: translation.credit,
    published: translation.published,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      await translationsApi.update(work.id, translation.id, meta);
      setSaved(true);
      reload();
    } catch (e) {
      setError(apiErrorMessage(e, 'Не удалось сохранить настройки перевода'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="translation-panel">
      <summary>Настройки перевода</summary>
      <form className="translation-form" onSubmit={(event) => void save(event)}>
        <CreditsFields
          meta={meta}
          setMeta={(value) => {
            setMeta(value);
            setSaved(false);
          }}
        />
        <label>
          <input
            type="checkbox"
            checked={meta.published}
            onChange={(e) => {
              setMeta({ ...meta, published: e.target.checked });
              setSaved(false);
            }}
          />{' '}
          Показывать читателям
        </label>
        <p>
          {translation.target_work_id
            ? 'Читатели увидят ссылки между открытыми местами обоих изданий.'
            : 'Читатели увидят только страницы, отмеченные как проверенные.'}
        </p>
        <button className="btn btn-secondary" disabled={busy}>
          Сохранить настройки
        </button>
        {saved && <p role="status">Настройки сохранены</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  );
}
