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
  const [tasks, setTasks] = useState<ManualTask[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    const load = forEditor ? manualProofreading.questions : manualProofreading.mine;
    load().then(
      (result) => {
        if (!cancelled) setTasks(result);
      },
      (err: unknown) => {
        if (!cancelled) setError(apiErrorMessage(err, 'Не удалось получить результаты вычитки'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [forEditor]);
  if (!tasks.length && !error) return null;
  return (
    <section className="manual-history">
      <h2>{forEditor ? 'Спорные строки' : 'Ручная вычитка'}</h2>
      {error && <p role="alert">{error}</p>}
      <ul className="manual-list">
        {tasks.map((task) => (
          <li key={task.id}>
            <Link to={manualTaskPath(task.id)}>
              {task.work_title} · {pageLabel(task.page_number, task.page_offset)}
            </Link>
            <span>{forEditor ? task.question : manualTaskStatus(task)}</span>
            {task.stale && <span>Текст изменился</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ManualStarterToggle({ target, id }: { target: ManualStarterTarget; id: number }) {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const chapter = target === 'chapter';

  useEffect(() => {
    let cancelled = false;
    manualProofreading.starter(target, id).then(
      (status) => {
        if (!cancelled) setEnabled(status);
      },
      (err: unknown) => {
        if (!cancelled) setError(apiErrorMessage(err, 'Не удалось загрузить настройки сверки'));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [target, id]);

  async function toggle() {
    setBusy(true);
    setError('');
    try {
      setEnabled(await manualProofreading.setStarter(target, id, !enabled));
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось сохранить настройки сверки'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {enabled !== undefined && (
        <label>
          <input type="checkbox" checked={enabled} disabled={busy} onChange={() => void toggle()} />{' '}
          {chapter
            ? 'Предлагать полосы этой главы для быстрой сверки'
            : 'Предлагать эту полосу для быстрой сверки'}
        </label>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
