import { useTranslation } from 'react-i18next';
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
import { translationLanguage, translationPath } from '../utils/translationPaths';

function CreditsFields({
  meta,
  setMeta,
}: {
  meta: TranslationMeta;
  setMeta: (value: TranslationMeta) => void;
}) {
  const { t } = useTranslation('translations');
  return (
    <div className="translation-fields">
      <label>
        {t('title')}
        <input
          required
          value={meta.title}
          onChange={(e) => setMeta({ ...meta, title: e.target.value })}
        />
      </label>
      <label>
        {t('translator')}
        <input
          value={meta.translator}
          onChange={(e) => setMeta({ ...meta, translator: e.target.value })}
        />
      </label>
      <label>
        {t('credit')}
        <input value={meta.credit} onChange={(e) => setMeta({ ...meta, credit: e.target.value })} />
      </label>
    </div>
  );
}

export function NewTranslation({ work, params }: { work: Work; params: URLSearchParams }) {
  const { t, i18n } = useTranslation('translations');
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
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [busy, setBusy] = useState(false);

  async function findWork() {
    const candidate = targetAddress.trim();
    const id = numericId(/\/works\/([^/?#]+)/.exec(candidate)?.[1] ?? candidate);
    if (!id || id === work.id) {
      setFailure({ key: 'targetInvalid' });
      return;
    }
    setBusy(true);
    setFailure(undefined);
    try {
      const { data } = await worksApi.get(id);
      setTarget(data);
      setMeta((current) => ({ ...current, title: current.title || data.title }));
      if (data.language) setLanguage(data.language);
    } catch (e) {
      setFailure({ cause: e, key: 'workMissing' });
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(undefined);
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
      setFailure({ cause: e, key: 'createFailed' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link to={workPath(work)}>← {work.title}</Link>
      <h1>{t('common:reading.addTranslation')}</h1>
      <form className="translation-form" onSubmit={(event) => void submit(event)}>
        <label>
          {t('kind')}
          <select
            value={imported ? 'imported' : 'new'}
            onChange={(e) => setImported(e.target.value === 'imported')}
          >
            <option value="new">{t('new')}</option>
            <option value="imported">{t('uploaded')}</option>
          </select>
        </label>
        {imported && (
          <div className="translation-fields">
            <label>
              {t('targetAddress')}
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
              {t('findVolume')}
            </button>
            {target && <Link to={workPath(target)}>{target.title}</Link>}
          </div>
        )}
        <label>
          {t('language')}
          <input
            required
            list="translation-languages"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
          />
        </label>
        <datalist id="translation-languages">
          {['ru', 'en', 'de', 'fr', 'es', 'it', 'pt', 'uk', 'pl'].map((code) => (
            <option key={code} value={code}>
              {translationLanguage(code, i18n.language)}
            </option>
          ))}
        </datalist>
        <CreditsFields meta={meta} setMeta={setMeta} />
        {error && <p role="alert">{error}</p>}
        <button className="btn btn-primary" disabled={busy || (imported && !target)}>
          {t('createDraft')}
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
  const { t } = useTranslation('translations');
  const [meta, setMeta] = useState<TranslationMeta>({
    title: translation.title,
    translator: translation.translator,
    credit: translation.credit,
    published: translation.published,
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [saved, setSaved] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setFailure(undefined);
    setSaved(false);
    try {
      await translationsApi.update(work.id, translation.id, meta);
      setSaved(true);
      reload();
    } catch (e) {
      setFailure({ cause: e, key: 'settingsFailed' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="translation-panel">
      <summary>{t('settings')}</summary>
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
          {t('showToReaders')}
        </label>
        <p>{translation.target_work_id ? t('publishedAligned') : t('publishedHosted')}</p>
        <button className="btn btn-secondary" disabled={busy}>
          {t('saveSettings')}
        </button>
        {saved && <p role="status">{t('settingsSaved')}</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  );
}
