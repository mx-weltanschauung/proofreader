import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { documentCatalogApi } from '../services/api';
import type {
  CatalogConcept,
  CatalogConceptAssignment,
  CatalogEdition,
  CatalogEditionName,
  CatalogHeading,
  CatalogLinks,
  CatalogSection,
} from '../types';
import { apiErrorStatus } from '../utils/apiError';
import './DocumentCatalogEditor.css';

interface Props {
  id: number;
  edition: CatalogEditionName;
  // null — заголовки берутся из разметки, отдельного текста редакции на экране нет.
  sourceVersion: string | undefined | null;
  onReloadSource?: () => void;
  disabled?: boolean;
  onCancel: () => void;
  onSaved?: (edition: CatalogEdition) => void;
  onEditionChange?: (edition: CatalogEdition | undefined) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

const headingNeedsReview = 'needs-review';

function headingLabel(heading: CatalogHeading, index: number, headings: CatalogHeading[]) {
  const repeats = headings.filter((other) => other.title === heading.title);
  if (repeats.length === 1) return heading.title;
  const context = [headings[index - 1]?.title, headings[index + 1]?.title]
    .filter(Boolean)
    .join(' → ');
  return `${heading.title} (${repeats.indexOf(heading) + 1}/${repeats.length} · ${context})`;
}

function SavedLinks({ links }: { links: CatalogLinks }) {
  const { t } = useTranslation('articles');
  if (links.sections.length === 0 && links.concepts.length === 0) {
    return <p>{t('catalog.emptyMarkup')}</p>;
  }
  return (
    <>
      <h4>{t('catalog.sections')}</h4>
      {links.sections.length ? (
        <ul aria-label={t('catalog.sections')}>
          {links.sections.map(({ id, title }) => (
            <li key={id}>{title}</li>
          ))}
        </ul>
      ) : (
        <p>{t('catalog.noSelectedSections')}</p>
      )}
      <h4>{t('catalog.concepts')}</h4>
      {links.concepts.length ? (
        <ol aria-label={t('catalog.concepts')}>
          {links.concepts.map(({ id, title, question, heading_id, is_primary }) => (
            <li key={id}>
              <span>{title}</span>
              {is_primary && (
                <>
                  {' '}
                  · <strong>{t('catalog.primaryConcept')}</strong>
                </>
              )}
              {question && <div>{question}</div>}
              <div>{heading_id ? <code>{heading_id}</code> : t('catalog.noHeading')}</div>
            </li>
          ))}
        </ol>
      ) : (
        <p>{t('catalog.noSelectedConcepts')}</p>
      )}
    </>
  );
}

export function DocumentCatalogEditor({
  id,
  edition,
  disabled = false,
  sourceVersion,
  onReloadSource,
  onCancel,
  onSaved,
  onDirtyChange,
  onEditionChange,
}: Props) {
  const { t } = useTranslation('articles');
  const [basis, setBasis] = useState<CatalogEdition>();
  const [latest, setLatest] = useState<CatalogEdition>();
  const [sections, setSections] = useState<CatalogSection[]>([]);
  const [sectionIDs, setSectionIDs] = useState<number[]>([]);
  const [concepts, setConcepts] = useState<CatalogConceptAssignment[]>([]);
  const [choices, setChoices] = useState<CatalogConcept[]>([]);
  const [prefix, setPrefix] = useState('');
  const [error, setError] = useState('');
  const [searchFailed, setSearchFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);
  const [reload, setReload] = useState(0);
  const [conflicted, setConflicted] = useState(false);
  const visibleVersion = latest ?? basis;
  const sourceMismatch = Boolean(
    sourceVersion !== null && visibleVersion && visibleVersion.text_version !== sourceVersion,
  );
  const canSave = Boolean(basis && !sourceMismatch && !conflicted && !latest && !disabled && !busy);
  const canCompare = latest && !sourceMismatch && !disabled && !busy;
  const readyEdition = !sourceMismatch && !conflicted && !latest ? basis : undefined;

  const changed = (value: boolean) => {
    dirty.current = value;
    onDirtyChange?.(value);
  };

  useEffect(() => {
    let active = true;
    Promise.all([documentCatalogApi.edition(id, edition), documentCatalogApi.sections()])
      .then(([{ data }, sectionResponse]) => {
        if (!active) return;
        setSections(sectionResponse.data);
        if (dirty.current) {
          setLatest(data);
          setError('catalog.conflict');
          return;
        }
        setBasis(data);
        setSectionIDs(data.sections.map(({ id }) => id));
        setConcepts(data.concepts);
        setLatest(undefined);
        setConflicted(false);
        setError('');
      })
      .catch((cause: unknown) => {
        if (active)
          setError(apiErrorStatus(cause) === 403 ? 'catalog.denied' : 'catalog.loadFailed');
      });
    return () => {
      active = false;
    };
  }, [id, edition, sourceVersion, reload]);

  useEffect(() => {
    let active = true;
    documentCatalogApi
      .concepts(prefix)
      .then(({ data }) => {
        if (active) {
          setChoices(data);
          setSearchFailed(false);
        }
      })
      .catch(() => {
        if (active) {
          setChoices([]);
          setSearchFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [prefix]);

  useEffect(() => {
    onEditionChange?.(readyEdition);
  }, [readyEdition, onEditionChange]);

  const modify = (next: CatalogConceptAssignment[]) => {
    setConcepts(next);
    changed(true);
  };

  const reorder = (from: number, to: number) => {
    const next = [...concepts];
    [next[from], next[to]] = [next[to], next[from]];
    modify(next);
  };

  const getLatest = async () => {
    try {
      const { data } = await documentCatalogApi.edition(id, edition);
      setLatest(data);
    } catch (cause: unknown) {
      setError(apiErrorStatus(cause) === 403 ? 'catalog.denied' : 'catalog.loadFailed');
    }
  };

  const save = async () => {
    if (!basis || !canSave) return;
    const { publication_revision, text_version, published_version, draft_version, review_status } =
      basis;
    setBusy(true);
    setError('');
    try {
      const { data } = await documentCatalogApi.saveEdition(id, edition, {
        publication_revision,
        text_version,
        published_version,
        draft_version,
        review_status,
        section_ids: sectionIDs,
        concepts: concepts.map(({ concept_id, question, heading_id, is_primary }) => ({
          concept_id,
          question,
          heading_id,
          is_primary,
        })),
      });
      setBasis(data);
      setConcepts(data.concepts);
      setSectionIDs(data.sections.map(({ id }) => id));
      changed(false);
      onSaved?.(data);
    } catch (cause: unknown) {
      const status = apiErrorStatus(cause);
      setError(
        status === 409
          ? 'catalog.conflict'
          : status === 403
            ? 'catalog.denied'
            : 'catalog.saveFailed',
      );
      if (status === 409) {
        setConflicted(true);
        await getLatest();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="document-catalog-editor" aria-label={t('catalog.markup')}>
      <h2>{t('catalog.markup')}</h2>
      {edition === 'published' && <p>{t('catalog.publishedHint')}</p>}
      {error && <p role="alert">{t(error)}</p>}
      {(sourceMismatch || (conflicted && !latest)) && (
        <div>
          {sourceMismatch && <p role="alert">{t('catalog.sourceChanged')}</p>}
          {onReloadSource && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || disabled}
              onClick={() => {
                if (dirty.current && !window.confirm(t('catalog.confirmReload'))) return;
                setReload((value) => value + 1);
                onReloadSource();
              }}
            >
              {t('catalog.reloadText')}
            </button>
          )}
        </div>
      )}
      {!basis && !error && <p role="status">{t('loading')}</p>}
      {basis && (
        <>
          {basis.needs_review && <p role="status">{t('catalog.reviewNeeded')}</p>}
          {basis.needs_review && basis.published && !latest && (
            <details open>
              <summary>{t('catalog.publishedMarkup')}</summary>
              <SavedLinks links={basis.published} />
            </details>
          )}
          {latest && (
            <div className="document-catalog-conflict">
              <h3>{t('catalog.currentMarkup')}</h3>
              <p>{latest.title}</p>
              <SavedLinks links={latest} />
              {latest.published && (
                <details>
                  <summary>{t('catalog.publishedMarkup')}</summary>
                  <SavedLinks links={latest.published} />
                </details>
              )}
              {canCompare && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setConcepts(latest.concepts);
                    setSectionIDs(latest.sections.map(({ id }) => id));
                    setBasis(latest);
                    setLatest(undefined);
                    setConflicted(false);
                    setError('');
                    changed(false);
                  }}
                >
                  {t('catalog.discardLocal')}
                </button>
              )}
              {canCompare && basis.text_version === latest.text_version && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setBasis(latest);
                    setLatest(undefined);
                    setConflicted(false);
                    setError('');
                    changed(true);
                  }}
                >
                  {t('catalog.keepLocal')}
                </button>
              )}
            </div>
          )}
          <fieldset
            disabled={
              busy ||
              disabled ||
              sourceMismatch ||
              (latest !== undefined && basis.text_version !== latest.text_version)
            }
          >
            <legend>{t('catalog.sections')}</legend>
            {sections.length === 0 && <p>{t('catalog.noSections')}</p>}
            {sections.map((section) => (
              <label key={section.id} className="document-catalog-check">
                <input
                  type="checkbox"
                  checked={sectionIDs.includes(section.id)}
                  onChange={(event) => {
                    setSectionIDs(
                      event.target.checked
                        ? [...sectionIDs, section.id]
                        : sectionIDs.filter((value) => value !== section.id),
                    );
                    changed(true);
                  }}
                />
                {section.title}
              </label>
            ))}
          </fieldset>
          <fieldset
            disabled={
              busy ||
              disabled ||
              sourceMismatch ||
              (latest !== undefined && basis.text_version !== latest.text_version)
            }
          >
            <legend>{t('catalog.concepts')}</legend>
            <label>
              {t('catalog.findConcept')}
              <input
                type="search"
                value={prefix}
                onChange={(event) => setPrefix(event.target.value)}
              />
            </label>
            {searchFailed && <p role="alert">{t('catalog.loadFailed')}</p>}
            {choices.length === 0 && !searchFailed && <p>{t('catalog.noConcepts')}</p>}
            <div className="document-catalog-choices">
              {choices.map((choice) => (
                <button
                  key={choice.id}
                  type="button"
                  className="btn btn-secondary"
                  disabled={concepts.some(({ concept_id }) => concept_id === choice.id)}
                  onClick={() =>
                    modify([
                      ...concepts,
                      {
                        ...choice,
                        concept_id: choice.id,
                        question: '',
                        heading_id: '',
                        is_primary: false,
                      },
                    ])
                  }
                >
                  {choice.title}
                </button>
              ))}
            </div>
            <ol>
              {concepts.map((concept, index) => {
                const missing = Boolean(
                  concept.heading_id && !basis.headings.some(({ id }) => id === concept.heading_id),
                );
                const patch = (change: Partial<CatalogConceptAssignment>) =>
                  modify(
                    concepts.map((item) =>
                      item.id === concept.id ? { ...item, ...change } : item,
                    ),
                  );
                return (
                  <li key={concept.id}>
                    <h3>{concept.title}</h3>
                    <div className="document-catalog-choices">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() =>
                          modify(
                            concepts.map((item) => ({
                              ...item,
                              is_primary: item.id === concept.id && !concept.is_primary,
                            })),
                          )
                        }
                      >
                        {t(concept.is_primary ? 'catalog.clearPrimary' : 'catalog.makePrimary')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={index === 0}
                        onClick={() => reorder(index, index - 1)}
                      >
                        {t('catalog.up')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={index === concepts.length - 1}
                        onClick={() => reorder(index, index + 1)}
                      >
                        {t('catalog.down')}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => modify(concepts.filter(({ id }) => id !== concept.id))}
                      >
                        {t('catalog.remove')}
                      </button>
                    </div>
                    <label>
                      {t('catalog.question')}
                      <textarea
                        value={concept.question}
                        onChange={(event) => patch({ question: event.target.value })}
                      />
                    </label>
                    <label>
                      {t('catalog.answer')}
                      <select
                        value={concept.needs_heading ? headingNeedsReview : concept.heading_id}
                        onChange={(event) =>
                          patch({ heading_id: event.target.value, needs_heading: false })
                        }
                      >
                        {concept.needs_heading && (
                          <option disabled value={headingNeedsReview}>
                            {t('catalog.chooseHeading')}
                          </option>
                        )}
                        {missing && (
                          <option value={concept.heading_id}>{t('catalog.headingMissing')}</option>
                        )}
                        <option value="">{t('catalog.noHeading')}</option>
                        {basis.headings.map((heading, i) => (
                          <option key={heading.id} value={heading.id}>
                            {headingLabel(heading, i, basis.headings)}
                          </option>
                        ))}
                      </select>
                    </label>
                    {(missing || concept.needs_heading) && <p>{t('catalog.headingMissing')}</p>}
                  </li>
                );
              })}
            </ol>
          </fieldset>
        </>
      )}
      <div className="document-catalog-choices">
        {basis && (
          <button
            type="button"
            className="btn btn-primary"
            disabled={
              !canSave ||
              concepts.some(
                ({ heading_id, needs_heading }) =>
                  needs_heading ||
                  (heading_id && !basis.headings.some(({ id }) => id === heading_id)),
              )
            }
            onClick={() => void save()}
          >
            {t('catalog.save')}
          </button>
        )}
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={() => {
            if (dirty.current && !window.confirm(t('catalog.confirmDiscard'))) return;
            changed(false);
            onCancel();
          }}
        >
          {t('catalog.close')}
        </button>
      </div>
    </section>
  );
}
