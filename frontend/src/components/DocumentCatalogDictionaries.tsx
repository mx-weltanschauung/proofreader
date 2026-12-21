import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { conceptsApi, documentCatalogApi } from '../services/api';
import type { CatalogConcept, CatalogIndexTerm, CatalogSection } from '../types';
import { apiErrorStatus } from '../utils/apiError';
import './DocumentCatalogEditor.css';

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
    <fieldset disabled={busy}>
      <legend>{t('catalog.indexLinks')}</legend>
      <label>
        {t('catalog.findIndex')}
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      {current?.failed && <p role="alert">{t('catalog.loadFailed')}</p>}
      <div className="document-catalog-choices">
        {current?.items.map((item) => (
          <button
            type="button"
            className="btn btn-secondary"
            key={item.id}
            disabled={selected.some(({ id }) => id === item.id)}
            onClick={() => setSelected([...selected, item])}
          >
            {item.title}
          </button>
        ))}
      </div>
      <ul>
        {selected.map((item) => (
          <li key={item.id}>
            <span>{item.title}</span>{' '}
            <button
              type="button"
              className="btn btn-secondary"
              aria-label={t('catalog.removeLink', { title: item.title })}
              onClick={() => setSelected(selected.filter(({ id }) => id !== item.id))}
            >
              {t('catalog.remove')}
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert">{t('catalog.saveFailed')}</p>}
      <button type="button" className="btn btn-primary" onClick={() => void save()}>
        {t('catalog.saveIndexLinks')}
      </button>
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
  const [edit, setEdit] = useState<{ id?: number; title: string; position: number }>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const request =
      kind === 'sections'
        ? documentCatalogApi.sections()
        : documentCatalogApi.concepts(prefix, offset);
    request
      .then(({ data }) => {
        if (active) setRows(data);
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
          edit.id,
        );
      } else {
        await documentCatalogApi.saveConcept({ title: edit.title }, edit.id);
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

  const selectedConcept = kind === 'concepts' && rows.find(({ id }) => id === edit?.id);

  return (
    <details
      className="document-catalog-editor"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t('catalog.manage')}</summary>
      <div className="document-catalog-choices">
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
      {kind === 'concepts' && (
        <label>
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
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => {
                setError('');
                setEdit({
                  id: row.id,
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
      {kind === 'concepts' && (offset > 0 || rows.length === 50) && (
        <div className="document-catalog-choices">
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
      <button
        type="button"
        className="btn btn-secondary"
        disabled={busy}
        onClick={() => {
          setError('');
          setEdit({ title: '', position: 0 });
        }}
      >
        {t(kind === 'sections' ? 'catalog.newSection' : 'catalog.newConcept')}
      </button>
      {error && <p role="alert">{t(error)}</p>}
      {edit && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {edit.id !== undefined && <p>{t('catalog.renameWarning')}</p>}
          <fieldset disabled={busy}>
            <label>
              {t('catalog.title')}
              <input
                value={edit.title}
                required
                maxLength={500}
                onChange={(event) => setEdit({ ...edit, title: event.target.value })}
              />
            </label>
            {kind === 'sections' && (
              <label>
                {t('catalog.position')}
                <input
                  type="number"
                  step={1}
                  required
                  value={edit.position}
                  onChange={(event) => setEdit({ ...edit, position: Number(event.target.value) })}
                />
              </label>
            )}
            <div className="document-catalog-choices">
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
      )}
      {selectedConcept && (
        <CatalogIndexLinks
          key={selectedConcept.id}
          concept={selectedConcept}
          onChanged={() => {
            setRevision((value) => value + 1);
            onChanged?.();
          }}
        />
      )}
    </details>
  );
}
