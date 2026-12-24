import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { conceptsApi, documentCatalogApi } from '../services/api';
import type { CatalogConcept, CatalogIndexTerm, CatalogSection } from '../types';
import { apiErrorStatus } from '../utils/apiError';
import './DocumentCatalogDictionaries.css';

type Dictionary = 'sections' | 'concepts';

function CatalogIndexLinks({
  concept,
  onChanged,
}: {
  concept: CatalogConcept;
  onChanged: () => void;
}) {
  const { t } = useTranslation('articles');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<CatalogIndexTerm[]>(concept.index_links ?? []);
  const [result, setResult] = useState<{
    query: string;
    items: CatalogIndexTerm[];
    failed?: boolean;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const prefix = query.trim();

  useEffect(() => {
    if (!prefix) return;
    let active = true;
    conceptsApi
      .list({ q: prefix, limit: 30 })
      .then(({ data }) => {
        if (active) setResult({ query: prefix, items: data ?? [] });
      })
      .catch(() => {
        if (active) setResult({ query: prefix, items: [], failed: true });
      });
    return () => {
      active = false;
    };
  }, [prefix]);

  const save = async () => {
    setBusy(true);
    setError(false);
    try {
      const { data } = await documentCatalogApi.replaceIndexLinks(
        concept.id,
        selected.map(({ id }) => id),
      );
      setSelected(data);
      onChanged();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };

  const current = result?.query === prefix ? result : undefined;
  return (
    <fieldset disabled={busy} className="catalog-dictionaries__links">
      <legend>{t('catalog.indexLinks')}</legend>
      {selected.length > 0 ? (
        <ul className="catalog-dictionaries__linked-items" role="list">
          {selected.map((item) => (
            <li key={item.id}>
              <span>{item.title}</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                aria-label={t('catalog.removeLink', { title: item.title })}
                onClick={() => setSelected(selected.filter(({ id }) => id !== item.id))}
              >
                {t('catalog.remove')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="catalog-dictionaries__hint">{t('catalog.noIndexLinks')}</p>
      )}
      <label className="catalog-dictionaries__label">
        {t('catalog.findIndex')}
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {current?.failed && <p role="alert">{t('catalog.loadFailed')}</p>}
      {prefix &&
        current &&
        !current.failed &&
        (current.items.length > 0 ? (
          <div className="catalog-dictionaries__actions catalog-dictionaries__matches">
            {current.items.map((item) => (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                key={item.id}
                disabled={selected.some(({ id }) => id === item.id)}
                onClick={() => setSelected([...selected, item])}
              >
                {item.title}
              </button>
            ))}
          </div>
        ) : (
          <p className="catalog-dictionaries__hint" role="status">
            {t('catalog.noIndexMatches')}
          </p>
        ))}
      {error && <p role="alert">{t('catalog.saveFailed')}</p>}
      <div className="catalog-dictionaries__actions">
        <button type="button" className="btn btn-primary" onClick={() => void save()}>
          {t('catalog.saveIndexLinks')}
        </button>
      </div>
    </fieldset>
  );
}

export function DocumentCatalogDictionaries({ onChanged }: { onChanged?: () => void }) {
  const { t } = useTranslation('articles');
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Dictionary>('sections');
  const [rows, setRows] = useState<(CatalogSection | CatalogConcept)[]>([]);
  const [prefix, setPrefix] = useState('');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [edit, setEdit] = useState<{
    row?: CatalogSection | CatalogConcept;
    title: string;
    position: number;
  }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const heading = useRef<HTMLHeadingElement>(null);
  const renameHintId = useId();
  const editedRow = edit?.row;
  const editing = edit !== undefined;
  const createLabel = t(kind === 'sections' ? 'catalog.newSection' : 'catalog.newConcept');

  useEffect(() => {
    if (editing) heading.current?.focus();
  }, [editedRow, editing]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const request =
      kind === 'sections'
        ? documentCatalogApi.sections()
        : documentCatalogApi.concepts(prefix, offset);
    request
      .then(({ data }) => {
        if (active) setRows(data ?? []);
      })
      .catch((cause: unknown) => {
        if (active)
          setError(apiErrorStatus(cause) === 403 ? 'catalog.denied' : 'catalog.loadFailed');
      });
    return () => {
      active = false;
    };
  }, [kind, prefix, offset, revision, open]);

  const save = async () => {
    if (!edit || busy) return;
    setError('');
    setBusy(true);
    try {
      if (kind === 'sections') {
        await documentCatalogApi.saveSection(
          { title: edit.title, position: edit.position },
          editedRow?.id,
        );
      } else {
        await documentCatalogApi.saveConcept({ title: edit.title }, editedRow?.id);
      }
      setEdit(undefined);
      setRevision((value) => value + 1);
      onChanged?.();
    } catch (cause: unknown) {
      const status = apiErrorStatus(cause);
      setError(
        status === 409
          ? 'catalog.duplicateTitle'
          : status === 403
            ? 'catalog.denied'
            : 'catalog.saveFailed',
      );
    } finally {
      setBusy(false);
    }
  };

  const selectedConcept = kind === 'concepts' && editedRow;

  return (
    <details
      className="catalog-dictionaries"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t('catalog.manage')}</summary>
      <div className="catalog-dictionaries__actions catalog-dictionaries__tabs">
        {(['sections', 'concepts'] as const).map((value) => (
          <button
            type="button"
            className="btn btn-secondary"
            key={value}
            aria-pressed={kind === value}
            disabled={busy}
            onClick={() => {
              setKind(value);
              setEdit(undefined);
              setError('');
              if (kind !== value) setRows([]);
              setOffset(0);
            }}
          >
            {t(`catalog.${value}`)}
          </button>
        ))}
      </div>
      {error && <p role="alert">{t(error)}</p>}
      <div className="catalog-dictionaries__layout">
        <div className="catalog-dictionaries__list">
          {kind === 'concepts' && (
            <label className="catalog-dictionaries__label">
              {t('catalog.findConcept')}
              <input
                type="search"
                value={prefix}
                onChange={(event) => {
                  setPrefix(event.target.value);
                  setOffset(0);
                }}
              />
            </label>
          )}
          {rows.length > 0 && (
            <ul className="catalog-dictionaries__items" role="list">
              {rows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    className="btn btn-ghost catalog-dictionaries__item"
                    aria-pressed={row.id === editedRow?.id}
                    disabled={busy}
                    onClick={() => {
                      setError('');
                      setEdit({
                        row,
                        title: row.title,
                        position: 'position' in row ? row.position : 0,
                      });
                    }}
                  >
                    {row.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {kind === 'concepts' && (offset > 0 || rows.length === 50) && (
            <div className="catalog-dictionaries__actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={offset === 0}
                onClick={() => setOffset(offset - 50)}
              >
                {t('catalog.previous')}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={rows.length < 50}
                onClick={() => setOffset(offset + 50)}
              >
                {t('catalog.next')}
              </button>
            </div>
          )}
          <div className="catalog-dictionaries__actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => {
                setError('');
                setEdit({ title: '', position: 0 });
              }}
            >
              {createLabel}
            </button>
          </div>
        </div>
        {edit && (
          <div className="catalog-dictionaries__fields">
            <h2 ref={heading} tabIndex={-1}>
              {editedRow?.title ?? createLabel}
            </h2>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void save();
              }}
            >
              <fieldset disabled={busy} className="catalog-dictionaries__form">
                <label className="catalog-dictionaries__label">
                  {t('catalog.title')}
                  <input
                    value={edit.title}
                    required
                    maxLength={500}
                    aria-describedby={editedRow ? renameHintId : undefined}
                    onChange={(event) => setEdit({ ...edit, title: event.target.value })}
                  />
                </label>
                {editedRow && (
                  <p className="catalog-dictionaries__hint" id={renameHintId}>
                    {t('catalog.renameWarning')}
                  </p>
                )}
                {kind === 'sections' && (
                  <label className="catalog-dictionaries__label">
                    {t('catalog.position')}
                    <input
                      type="number"
                      step={1}
                      required
                      value={edit.position}
                      onChange={(event) =>
                        setEdit({ ...edit, position: Number(event.target.value) })
                      }
                    />
                  </label>
                )}
                <div className="catalog-dictionaries__actions">
                  <button type="submit" className="btn btn-primary" disabled={!edit.title.trim()}>
                    {t('form.save')}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setEdit(undefined)}
                  >
                    {t('form.cancel')}
                  </button>
                </div>
              </fieldset>
            </form>
            {selectedConcept && (
              <div className="catalog-dictionaries__index">
                <CatalogIndexLinks
                  key={selectedConcept.id}
                  concept={selectedConcept}
                  onChanged={() => {
                    setRevision((value) => value + 1);
                    onChanged?.();
                  }}
                />
              </div>
            )}
          </div>
        )}
      </div>
    </details>
  );
}
