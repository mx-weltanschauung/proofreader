import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { catalogApi, type Publication } from '../services/catalog';
import { PublicationList } from './PublicationList';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { parseChapterAddress } from '../utils/chapterAddress';
import './PublicationCatalog.css';

export function OtherEditions({
  work,
  chapter,
  editable,
  shownIds,
  onFromPair,
}: {
  work: number;
  chapter: number;
  editable: boolean;
  shownIds: number[];
  onFromPair?: (path: string) => void;
}) {
  const { t } = useTranslation();
  const [list, setList] = useState<Publication[]>();
  const [failure, setFailure] = useState<{ key: string; cause?: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void catalogApi.editions(work, chapter, controller.signal).then(
      ({ data }) => {
        if (!controller.signal.aborted) setList(data);
      },
      (err: unknown) => {
        if (!controller.signal.aborted && apiErrorStatus(err) !== 404) {
          setFailure({ cause: err, key: 'pair.loadFailed' });
        }
      },
    );
    return () => controller.abort();
  }, [work, chapter, revision, editable]);

  const change = async (operation: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await operation();
      setRevision((n) => n + 1);
      return true;
    } catch (err: unknown) {
      setFailure({ cause: err, key: 'pair.saveFailed' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const visible = list?.filter((p) => !shownIds.includes(p.id)) ?? [];
  if (!visible.length && !editable && !error) return null;

  return (
    <section className="other-editions" aria-label={t('pair.heading')}>
      {visible.length > 0 && (
        <>
          <h2>{t('pair.heading')}</h2>
          <PublicationList publications={visible} linkByEdition />
        </>
      )}
      {editable && !!list?.length && (
        <details>
          <summary>{t('pair.manage')}</summary>
          <PublicationList
            publications={list}
            linkByEdition
            action={(p) => (
              <div className="catalog-controls">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy}
                  onClick={() => void change(() => catalogApi.removeEdition(work, chapter, p.id))}
                >
                  {t('pair.unlink')}
                </button>
                {onFromPair && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => onFromPair(p.path)}
                  >
                    {t('pair.createCard')}
                  </button>
                )}
              </div>
            )}
          />
        </details>
      )}
      {error && (
        <p role="alert" className="error-message">
          {error}
        </p>
      )}
      {editable && list && (
        <details>
          <summary>{t('pair.add')}</summary>
          <form
            className="catalog-controls"
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const data = new FormData(form);
              const address = String(data.get('address')).trim();
              const target = parseChapterAddress(address, window.location.origin);
              if (!target) {
                setFailure({ key: 'pair.addressRequired' });
                return;
              }
              void change(() =>
                catalogApi.confirmEdition(
                  work,
                  chapter,
                  target.workId,
                  target.chapterId,
                  String(data.get('evidence')).trim(),
                ),
              ).then((saved) => {
                if (saved) form.reset();
              });
            }}
          >
            <label>
              {t('pair.address')}
              <input name="address" required />
            </label>
            <label>
              {t('pair.evidence')}
              <input name="evidence" required maxLength={1000} />
            </label>
            <button type="submit" className="btn btn-secondary" disabled={busy}>
              {t('pair.confirm')}
            </button>
          </form>
        </details>
      )}
    </section>
  );
}
