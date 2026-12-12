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
  const [list, setList] = useState<Publication[]>();
  const [error, setError] = useState('');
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
          setError(apiErrorMessage(err, 'Не удалось загрузить другие издания'));
        }
      },
    );
    return () => controller.abort();
  }, [work, chapter, revision, editable]);

  const change = async (operation: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await operation();
      setRevision((n) => n + 1);
      return true;
    } catch (err: unknown) {
      setError(apiErrorMessage(err, 'Не удалось сохранить связь'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const visible = list?.filter((p) => !shownIds.includes(p.id)) ?? [];
  if (!visible.length && !editable && !error) return null;

  return (
    <section className="other-editions" aria-label="Другие издания">
      {visible.length > 0 && (
        <>
          <h2>Другие издания</h2>
          <PublicationList publications={visible} linkByEdition />
        </>
      )}
      {editable && !!list?.length && (
        <details>
          <summary>Управление парами изданий</summary>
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
                  Убрать связь
                </button>
                {onFromPair && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy}
                    onClick={() => onFromPair(p.path)}
                  >
                    Создать карточку по паре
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
          <summary>Связать с&nbsp;другим изданием</summary>
          <form
            className="catalog-controls"
            onSubmit={(event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const data = new FormData(form);
              const address = String(data.get('address')).trim();
              const target = parseChapterAddress(address, window.location.origin);
              if (!target) {
                setError('Укажите ссылку на\u00a0главу или журнальную статью');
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
              Ссылка на другое издание
              <input name="address" required />
            </label>
            <label>
              Что подтверждает связь
              <input name="evidence" required maxLength={1000} />
            </label>
            <button type="submit" className="btn btn-secondary" disabled={busy}>
              Подтвердить связь
            </button>
          </form>
        </details>
      )}
    </section>
  );
}
