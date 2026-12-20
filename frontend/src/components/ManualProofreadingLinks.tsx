import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  manualProofreading,
  manualTaskPath,
  type ManualStarterTarget,
  type ManualTask,
} from '../services/manualProofreading';
import { apiErrorMessage } from '../utils/apiError';
import { manualTaskStatus, pageLabel } from '../utils/manualProofreadingLabels';
import './ManualProofreading.css';

export function ManualHistory({ forEditor = false }: { forEditor?: boolean }) {
  const { t } = useTranslation();
  const [tasks, setTasks] = useState<ManualTask[]>([]);
  const [failure, setFailure] = useState<{ cause: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t('manual.historyFailed')) : '';
  useEffect(() => {
    let cancelled = false;
    const load = forEditor ? manualProofreading.questions : manualProofreading.mine;
    load().then(
      (result) => {
        if (!cancelled) setTasks(result);
      },
      (err: unknown) => {
        if (!cancelled) setFailure({ cause: err });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [forEditor]);
  if (!tasks.length && !error) return null;
  return (
    <section className="manual-history">
      <h2>{forEditor ? t('manual.questions') : t('manual.history')}</h2>
      {error && <p role="alert">{error}</p>}
      <ul className="manual-list">
        {tasks.map((task) => (
          <li key={task.id}>
            <Link to={manualTaskPath(task.id)}>
              {task.work_title} · {pageLabel(task.page_number, task.page_offset)}
            </Link>
            <span>{forEditor ? task.question : manualTaskStatus(task)}</span>
            {task.stale && <span>{t('manual.stale')}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ManualStarterToggle({ target, id }: { target: ManualStarterTarget; id: number }) {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ key: string; cause: unknown }>();
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const chapter = target === 'chapter';

  useEffect(() => {
    let cancelled = false;
    manualProofreading.starter(target, id).then(
      (status) => {
        if (!cancelled) setEnabled(status);
      },
      (err: unknown) => {
        if (!cancelled) setFailure({ key: 'manual.settingsLoadFailed', cause: err });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [target, id]);

  async function toggle() {
    setBusy(true);
    setFailure(undefined);
    try {
      setEnabled(await manualProofreading.setStarter(target, id, !enabled));
    } catch (err) {
      setFailure({ key: 'manual.settingsSaveFailed', cause: err });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {enabled !== undefined && (
        <label>
          <input type="checkbox" checked={enabled} disabled={busy} onChange={() => void toggle()} />{' '}
          {chapter ? t('manual.starterChapter') : t('manual.starterPage')}
        </label>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
