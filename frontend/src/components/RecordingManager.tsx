import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { isAxiosError } from 'axios';
import toast from 'react-hot-toast';
import { usePlayer } from '../audio/playerStore';
import { audioApi } from '../services/api';
import { AudioUploadError, probeDuration, putWithProgress } from '../services/audioUpload';
import type { AudioRecording } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { recordingContentType } from '../utils/audio';
import './RecordingManager.css';

interface Deps {
  put: typeof putWithProgress;
  probe: typeof probeDuration;
}

interface Props {
  workId: number;
  chapterId: number;
  /** Записи ИМЕННО этой главы (без подглав), по position. */
  recordings: AudioRecording[];
  onChanged: () => Promise<void>;
  /** Подмена заливки и замера длительности в тестах. */
  deps?: Deps;
}

const DEFAULT_DEPS: Deps = { put: putWithProgress, probe: probeDuration };

/** Потолок сервера (maxRecordingBytes) — отказ до заливки, а не после. */
const MAX_BYTES = 2 * 1024 * 1024 * 1024;

/** Строка статуса пачки. Ключ — номер файла в пачке, а не имя: два «1.mp3» из
 *  разных папок иначе делили бы строку, и второй стирал бы итог первого. */
interface StatusLine {
  n: number;
  name: string;
  detail: { key: string; percent?: number } | { cause: unknown };
}

export const RecordingManager: React.FC<Props> = ({
  workId,
  chapterId,
  recordings,
  onChanged,
  deps = DEFAULT_DEPS,
}) => {
  const { t } = useTranslation('reader');
  const [reader, setReader] = useState('');
  const [status, setStatus] = useState<StatusLine[]>([]);
  const [busy, setBusy] = useState(false);
  /** Запись, у которой открыто поле «кто читает», и набранное в нём. */
  const [editing, setEditing] = useState<{ id: number; draft: string } | null>(null);

  // Строка файла n — заменить, если есть, иначе дописать в конец.
  const say = (line: StatusLine) =>
    setStatus((prev) =>
      prev.some(({ n }) => n === line.n)
        ? prev.map((current) => (current.n === line.n ? line : current))
        : [...prev, line],
    );

  const describeUpload = (detail: StatusLine['detail']) => {
    if ('key' in detail) return t(detail.key, { percent: detail.percent });
    const error = detail.cause;
    if (error instanceof AudioUploadError)
      return t(`audio.uploadError.${error.code}`, { status: error.status });
    if (isAxiosError(error) && !error.response) return t('audio.uploadOffline');
    return apiErrorMessage(error, t('audio.uploadFailed'));
  };

  // Файлы — по одному: параллельная заливка делила бы канал и перемешала бы
  // порядок позиций (позиция — в конец главы на момент регистрации).
  const attach = async (files: File[]) => {
    setBusy(true);
    setStatus([]);
    for (const [n, file] of files.entries()) {
      const type = recordingContentType(file.name);
      if (!type) {
        say({ n, name: file.name, detail: { key: 'audio.uploadFormat' } });
        continue;
      }
      if (file.size <= 0 || file.size > MAX_BYTES) {
        say({ n, name: file.name, detail: { key: 'audio.uploadSize' } });
        continue;
      }
      try {
        const seconds = await deps.probe(file);
        const { data: up } = await audioApi.recordingUploadURL(workId, chapterId, {
          content_type: type,
          bytes: file.size,
        });
        await deps.put(up.url, file, up.content_type, (loaded, total) =>
          say({
            n,
            name: file.name,
            detail: { key: 'audio.uploadPercent', percent: loaded / total },
          }),
        );
        await audioApi.registerRecording(workId, chapterId, {
          key: up.key,
          content_type: type,
          bytes: file.size,
          duration_ms: Math.round(seconds * 1000),
          reader: reader.trim(),
        });
        say({ n, name: file.name, detail: { key: 'audio.uploaded' } });
      } catch (err: unknown) {
        say({ n, name: file.name, detail: { cause: err } });
      }
    }
    setBusy(false);
    await onChanged();
  };

  /** true — действие прошло: поле правки чтеца закрывается только по успеху. */
  const run = async (action: () => Promise<unknown>, fallback: string): Promise<boolean> => {
    try {
      await action();
    } catch (err: unknown) {
      toast.error(apiErrorMessage(err, fallback));
      return false;
    }
    await onChanged();
    return true;
  };

  const saveReader = async (r: AudioRecording, value: string) => {
    const next = value.trim();
    if (
      next === r.reader ||
      (await run(
        () => audioApi.updateRecording(r.id, { reader: next }),
        t('audio.saveReaderFailed'),
      ))
    ) {
      setEditing(null);
    }
  };

  const remove = (r: AudioRecording) => {
    if (
      window.confirm(
        t(r.reader ? 'audio.deleteReaderConfirm' : 'audio.deleteConfirm', {
          number: r.position,
          reader: r.reader,
        }),
      )
    ) {
      void run(async () => {
        await audioApi.deleteRecording(r.id);
        // Удалённую запись проигрыватель доигрывал бы до 410 на перемотке.
        const player = usePlayer.getState();
        if (player.queue[player.index]?.key === `rec:${r.id}`) player.close();
      }, t('audio.deleteRecordingFailed'));
    }
  };

  return (
    <div className="audio-recordings-manage">
      {recordings.length > 0 && (
        <ol className="audio-recordings-manage-list">
          {recordings.map((r, i) =>
            editing?.id === r.id ? (
              <li key={r.id} className="audio-recordings-manage-item">
                <span>{r.position}.</span>
                <input
                  type="text"
                  aria-label={t('audio.readerLabel', { number: r.position })}
                  value={editing.draft}
                  autoFocus
                  onChange={(e) => setEditing({ id: r.id, draft: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveReader(r, editing.draft);
                    if (e.key === 'Escape') setEditing(null);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => void saveReader(r, editing.draft)}
                >
                  {t('audio.save')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setEditing(null)}
                >
                  {t('audio.abortEditing')}
                </button>
              </li>
            ) : (
              <li key={r.id} className="audio-recordings-manage-item">
                <span>{r.position}.</span>
                <span className="audio-recordings-reader">
                  {r.reader ? t('audio.narrator', { reader: r.reader }) : t('audio.noReader')}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  aria-label={t('audio.editReaderLabel', { number: r.position })}
                  onClick={() => setEditing({ id: r.id, draft: r.reader })}
                >
                  {t('audio.editReader')}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  aria-label={t('audio.moveUp')}
                  disabled={i === 0}
                  onClick={() =>
                    void run(
                      () => audioApi.updateRecording(r.id, { position: r.position - 1 }),
                      t('audio.moveFailed'),
                    )
                  }
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  aria-label={t('audio.moveDown')}
                  disabled={i === recordings.length - 1}
                  onClick={() =>
                    void run(
                      () => audioApi.updateRecording(r.id, { position: r.position + 1 }),
                      t('audio.moveFailed'),
                    )
                  }
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  aria-label={t('audio.deleteLabel', { number: r.position })}
                  onClick={() => remove(r)}
                >
                  {t('audio.deleteRecording')}
                </button>
              </li>
            ),
          )}
        </ol>
      )}

      <div className="audio-recordings-attach">
        <label>
          {t('audio.uploadReader')}
          <input type="text" value={reader} onChange={(e) => setReader(e.target.value)} />
        </label>
        <label className="btn btn-secondary">
          {t('audio.attach')}
          <input
            type="file"
            multiple
            accept=".mp3,.m4a,.ogg,.opus,.flac"
            disabled={busy}
            className="audio-recordings-file"
            onChange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = '';
              if (files.length > 0) void attach(files);
            }}
          />
        </label>
      </div>

      {status.length > 0 && (
        <ul className="audio-recordings-status" aria-live="polite">
          {status.map((line) => (
            <li key={line.n}>
              {t('audio.uploadStatus', { name: line.name, detail: describeUpload(line.detail) })}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
