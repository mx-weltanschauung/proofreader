import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { documentCatalogApi } from '../services/api';
import type { CatalogConcept, CatalogSection } from '../types';
import { apiErrorStatus } from '../utils/apiError';
import './DocumentCatalogEditor.css';

type Dictionary = 'sections' | 'concepts';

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
    </details>
  );
}
