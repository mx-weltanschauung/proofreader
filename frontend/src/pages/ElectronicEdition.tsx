import { corpusLanguageTag } from '../utils/corpusLanguage';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  compositionPath,
  compositionsApi,
  type Composition,
  type CompositionVersion,
} from '../services/compositions';
import {
  type ElectronicDraft,
  type ElectronicDraftInput,
  type ElectronicSection,
  electronicDraftPath,
  electronicEditionsApi,
} from '../services/electronicEditions';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { chapterPath } from '../utils/paths';
import './Search.css';
import './ElectronicEdition.css';

const emptySection: ElectronicSection = { title: '', markdown: '' };

function positiveId(raw: string | null | undefined): number {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 && /^\d+$/.test(raw ?? '') ? id : 0;
}

type EditionData = {
  card: Composition;
  version?: CompositionVersion;
  draft?: ElectronicDraft;
};

function savedVersion(card: Composition, id: number) {
  return card.versions?.find((version) => version.id === id);
}

function versionSourceLabel(
  card: Composition,
  source: CompositionVersion['sources'][number],
  t: TFunction,
) {
  const publication = card.publications.find(
    (item) => item.publication.id === source.chapter_id,
  )?.publication;
  const version = source.version_id ? savedVersion(card, source.version_id) : undefined;
  return (
    [
      publication?.title ?? version?.title ?? (version && t(`version.kind.${version.kind}`)),
      source.citation,
    ]
      .filter(Boolean)
      .join(' · ') || (source.chapter_missing ? t('source.removed') : t('source.version'))
  );
}

function EditionForm({ card: initialCard, version: initialVersion, draft }: EditionData) {
  const { t, i18n } = useTranslation('electronicEdition');
  const navigate = useNavigate();
  const [card, setCard] = useState(initialCard);
  const [saved, setSaved] = useState(draft);
  const [input, setInput] = useState<ElectronicDraftInput>(
    draft ?? {
      composition_revision: initialCard.revision ?? 0,
      version_id: initialVersion?.id ?? 0,
      title: initialVersion?.inherited_metadata ? '' : initialVersion?.title || initialCard.title,
      language: initialVersion?.language ?? '',
      source: '',
      extent: 'full',
      sections: [emptySection],
    },
  );
  const [dirty, setDirty] = useState(!draft);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [fileErrorKey, setFileError] = useState('');
  const fileError = fileErrorKey ? t(fileErrorKey) : '';
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [conflict, setConflict] = useState(input.composition_revision !== card.revision);
  const section = input.sections[active];
  const version = savedVersion(card, input.version_id);

  function change(patch: Partial<ElectronicDraftInput>) {
    setInput((value) => ({ ...value, ...patch }));
    setDirty(true);
    setConfirm(false);
  }

  function changeSection(patch: Partial<ElectronicSection>) {
    setFileError('');
    change({
      sections: input.sections.map((value, i) => (i === active ? { ...value, ...patch } : value)),
    });
  }

  function reportFailure(err: unknown, key: string) {
    if (apiErrorStatus(err) === 409) {
      setConflict(true);
      setFailure({ key: 'error.conflict' });
    } else {
      setFailure({ cause: err, key });
    }
  }

  async function loadFile(file: File) {
    setBusy(true);
    setConfirm(false);
    setFileError('');
    try {
      if (file.size > 2 << 20) {
        setFileError('error.fileSize');
        return;
      }
      const markdown = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      changeSection({ markdown });
    } catch {
      setFileError('error.encoding');
    } finally {
      setBusy(false);
    }
  }

  async function refreshCard() {
    setBusy(true);
    setFailure(undefined);
    try {
      const { data } = await compositionsApi.get(card.id, new AbortController().signal);
      const currentVersion = savedVersion(data, input.version_id);
      if (!data.revision) return;
      setCard(data);
      change({
        composition_revision: data.revision,
        version_id: currentVersion?.id ?? 0,
        language: currentVersion?.language ?? input.language,
      });
      setConflict(false);
    } catch (err) {
      setFailure({ cause: err, key: 'error.refresh' });
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setFailure(undefined);
    try {
      const { data } = saved
        ? await electronicEditionsApi.update(saved.id, { ...input, revision: saved.revision })
        : await electronicEditionsApi.create(card.id, input);
      setInput(data);
      setSaved(data);
      setDirty(false);
      if (!saved) void navigate(electronicDraftPath(data.id), { replace: true });
    } catch (err) {
      reportFailure(err, 'error.save');
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!saved || dirty || fileError || conflict) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const { data } = await electronicEditionsApi.publish(saved.id, {
        revision: saved.revision,
        composition_revision: saved.composition_revision,
      });
      void navigate(chapterPath({ id: data.work_id }, { id: data.chapter_id }), { replace: true });
    } catch (err) {
      reportFailure(err, 'error.publish');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link to={compositionPath(card.id)}>← {card.title}</Link>
      <h1>{t('heading')}</h1>
      {version && (
        <p>
          {version.title || t(`version.kind.${version.kind}`)} · {version.language}
        </p>
      )}
      {card.authors.length > 0 && <p>{card.authors.map((author) => author.name).join(', ')}</p>}
      {!!version?.contributors.length && (
        <ul>
          {version.contributors.map((person, i) => (
            <li key={i}>
              {person.role === 'translator' ? t('credit.translator') : t('credit.editor')} ·{' '}
              {person.printed}
            </li>
          ))}
        </ul>
      )}
      {!!version?.sources.length && (
        <section>
          <h2>{t('source.heading')}</h2>
          <ul>
            {version.sources.map((source, i) => (
              <li key={i}>{versionSourceLabel(card, source, t)}</li>
            ))}
          </ul>
        </section>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (version && !busy && !conflict && !fileError) void save();
        }}
      >
        <fieldset className="electronic-form-fields" disabled={busy}>
          {(!version || draft?.version_id === 0) && (
            <label>
              {t('version.label')}
              <select
                required
                value={input.version_id || ''}
                onChange={(event) => {
                  const selected = savedVersion(card, positiveId(event.target.value));
                  change({
                    version_id: selected?.id ?? 0,
                    language: selected?.language ?? input.language,
                    composition_revision: card.revision ?? input.composition_revision,
                  });
                  setConflict(false);
                  setFailure(undefined);
                }}
              >
                <option value="">{t('version.choose')}</option>
                {card.versions?.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.title || t(`version.kind.${item.kind}`)} · {item.language}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="catalog-controls">
            <label>
              {t('title')}
              <input
                required
                maxLength={500}
                value={input.title}
                onChange={(event) => change({ title: event.target.value })}
              />
            </label>
            <label>
              {t('extent.label')}
              <select
                value={input.extent}
                onChange={(event) =>
                  change({ extent: event.target.value as ElectronicDraftInput['extent'] })
                }
              >
                <option value="full">{t('extent.full')}</option>
                <option value="abridged">{t('extent.abridged')}</option>
                <option value="unknown">{t('extent.unknown')}</option>
              </select>
            </label>
          </div>
          <label>
            {t('source.text')}
            <textarea
              required
              maxLength={1000}
              rows={2}
              value={input.source}
              onChange={(event) => change({ source: event.target.value })}
            />
          </label>
          <h2>{t('sections.heading')}</h2>
          <div className="catalog-controls">
            <label>
              {t('sections.active')}
              <select value={active} onChange={(event) => setActive(Number(event.target.value))}>
                {input.sections.map((value, i) => (
                  <option value={i} key={i}>
                    {value.title || t('sections.number', { number: i + 1 })}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={input.sections.length >= 200}
              onClick={() => {
                setActive(input.sections.length);
                change({ sections: [...input.sections, emptySection] });
              }}
            >
              {t('sections.add')}
            </button>
            {input.sections.length > 1 && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setActive(Math.max(0, active - 1));
                  change({ sections: input.sections.filter((_, i) => i !== active) });
                }}
              >
                {t('sections.remove')}
              </button>
            )}
          </div>
          <label>
            {t('sections.title')}
            <input
              maxLength={500}
              required={input.sections.length > 1}
              value={section.title}
              onChange={(event) => changeSection({ title: event.target.value })}
            />
          </label>
          <label>
            {t('sections.upload')}
            <input
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void loadFile(file);
              }}
            />
          </label>
          <MarkdownEditor
            key={active}
            initialContent={section.markdown}
            onChange={(markdown) => changeSection({ markdown })}
            textareaLabel={t('sections.markdown')}
            sanitizeUntrustedContent
          />
        </fieldset>
        {(fileError || error) && <p role="alert">{fileError || error}</p>}
        {conflict && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => void refreshCard()}
          >
            {t('refresh')}
          </button>
        )}
        <button
          type="submit"
          className="btn btn-secondary"
          disabled={!version || busy || conflict || !!fileError}
        >
          {t('save')}
        </button>
      </form>

      {saved && (
        <>
          <h2 id="electronic-preview">{t('preview')}</h2>
          {dirty && <p>{t('preview.save')}</p>}
          <section aria-labelledby="electronic-preview" className="electronic-preview">
            {saved.warnings.length > 0 && (
              <ul>
                {saved.warnings.map((warning, index) => {
                  const detail = saved.warning_details?.[index];
                  return (
                    <li key={warning}>
                      {i18n.language === 'ru'
                        ? warning
                        : detail
                          ? t(`warning.${detail.code}`, { section: detail.section })
                          : t('warning.validation')}
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="electronic-preview-source">
              <strong>{t('source.text')}</strong>
              <p>{saved.source}</p>
            </div>
            {saved.preview.map((part, i) => (
              <div
                key={i}
                className="electronic-preview-section"
                lang={corpusLanguageTag(saved.language, '')}
                dangerouslySetInnerHTML={{ __html: part.html }}
              />
            ))}
          </section>
          {confirm ? (
            <section aria-label={t('publish.confirm')}>
              <p>{t('publish.publicAddress')}</p>
              <div className="catalog-controls">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || conflict}
                  onClick={() => void publish()}
                >
                  {t('publish.submit')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => setConfirm(false)}
                >
                  {t('cancel')}
                </button>
              </div>
            </section>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || dirty || conflict || !!fileError}
              onClick={() => setConfirm(true)}
            >
              {t('publish.continue')}
            </button>
          )}
        </>
      )}
    </>
  );
}

function EditionLoader({
  draftId,
  compositionId,
  versionId,
}: {
  draftId: number;
  compositionId: number;
  versionId: number;
}) {
  const { t } = useTranslation('electronicEdition');
  const [loaded, setLoaded] = useState<EditionData>();
  const [recovered, setRecovered] = useState<ElectronicDraft>();
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const draft = draftId
        ? (await electronicEditionsApi.get(draftId, controller.signal)).data
        : undefined;
      if (draft?.published) {
        if (!controller.signal.aborted) setRecovered(draft);
        return;
      }
      try {
        const { data: card } = await compositionsApi.get(
          draft?.composition_id ?? compositionId,
          controller.signal,
        );
        const version = savedVersion(card, draft?.version_id ?? versionId);
        if (!card.revision || (!draft && !version))
          throw new Error('Saved composition version is unavailable');
        if (!controller.signal.aborted) setLoaded({ card, version, draft });
      } catch (err) {
        if (!draft || apiErrorStatus(err) !== 404) throw err;
        if (!controller.signal.aborted) setRecovered(draft);
      }
    };
    void load().catch((err: unknown) => {
      if (!controller.signal.aborted) setFailure({ cause: err, key: 'error.load' });
    });
    return () => controller.abort();
  }, [attempt, compositionId, draftId, versionId]);

  if (recovered) {
    return (
      <>
        <h1>{recovered.title}</h1>
        {recovered.published ? (
          recovered.publication ? (
            <Link
              to={chapterPath(
                { id: recovered.publication.work_id },
                { id: recovered.publication.chapter_id },
              )}
            >
              {t('open')}
            </Link>
          ) : (
            <p role="status">{t('publishedRemoved')}</p>
          )
        ) : (
          <>
            <p role="status">{t('copyMissingCard')}</p>
            <p>{recovered.source}</p>
            {recovered.sections.map((section, index) => (
              <label key={index}>
                {section.title || t('sections.number', { number: index + 1 })}
                <textarea rows={8} readOnly value={section.markdown} />
              </label>
            ))}
          </>
        )}
      </>
    );
  }
  if (error)
    return (
      <>
        <p role="alert">{error}</p>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setFailure(undefined);
            setAttempt((n) => n + 1);
          }}
        >
          {t('retry')}
        </button>
      </>
    );
  return loaded ? <EditionForm {...loaded} /> : <p role="status">{t('loading')}</p>;
}

export function ElectronicEdition() {
  const { t } = useTranslation('electronicEdition');
  const { id, draftId: rawDraftId } = useParams();
  const [query] = useSearchParams();
  const compositionId = positiveId(id);
  const versionId = positiveId(query.get('version_id'));
  const draftId = positiveId(rawDraftId);
  useDocumentTitle(t('heading'));

  return (
    <main className="search-container electronic-edition">
      {draftId || (compositionId && versionId) ? (
        <EditionLoader
          key={`${draftId}/${compositionId}/${versionId}`}
          draftId={draftId}
          compositionId={compositionId}
          versionId={versionId}
        />
      ) : (
        <p role="alert">{t('version.required')}</p>
      )}
    </main>
  );
}
