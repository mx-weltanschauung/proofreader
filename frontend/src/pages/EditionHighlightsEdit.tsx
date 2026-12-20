import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { chaptersApi, editionsApi } from '../services/api';
import { EditionHighlights } from '../components/EditionHighlights';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import type { Chapter, Edition, EditionHighlight, VolumeSummary } from '../types';
import { apiErrorMessage } from '../utils/apiError';
import { splitEditionVolumes } from '../utils/editionStats';
import { highlightCoordinate, highlightLabel } from '../utils/highlightLabel';
import { editionPath, numericId } from '../utils/paths';
import { pickableChapters } from '../utils/pickableChapters';
import { chapterLabel, volumeLabel, volumeName } from '../utils/volumeLabel';
import './EditionHighlightsEdit.css';

/** Потолок списка — тот же, что проверяет сервер (maxHighlights). */
export const MAX_HIGHLIGHTS = 8;

/** Что уходит на сервер: глава и подпись, по порядку. */
function payload(list: EditionHighlight[]) {
  return list.map(({ chapter_id, label }) => ({ chapter_id, label }));
}

/**
 * Правка избранного собрания: предпросмотр тем же компонентом, что на
 * главной, список пунктов со стрелками и выбор «том → глава». Сохраняется
 * список целиком — так же устроен и PUT на сервере.
 */
export const EditionHighlightsEdit: React.FC = () => {
  const { t } = useTranslation('editor');
  const { t: translateCommon } = useTranslation();
  const { id: idParam } = useParams<{ id: string }>();
  const id = numericId(idParam);

  const [edition, setEdition] = useState<Edition | null>(null);
  const [volumes, setVolumes] = useState<VolumeSummary[]>([]);
  const [saved, setSaved] = useState<EditionHighlight[]>([]);
  const [draft, setDraft] = useState<EditionHighlight[]>([]);
  const [pickVolume, setPickVolume] = useState('');
  const [chapters, setChapters] = useState<{ chapter: Chapter; depth: number }[]>([]);
  const [pickChapter, setPickChapter] = useState('');
  const [failure, setFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = failure ? apiErrorMessage(failure.cause, t(failure.key)) : '';
  const [isLoading, setIsLoading] = useState(true);
  // Первичная загрузка не удалась: пустой черновик сохранять нельзя — PUT
  // заменяет список целиком и стёр бы настоящий.
  const [loadFailed, setLoadFailed] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useDocumentTitle(
    edition ? t('highlights.title', { title: edition.title }) : t('highlights.heading'),
  );

  useEffect(() => {
    if (id === null) return;
    const load = async () => {
      try {
        const [e, v, h] = await Promise.all([
          editionsApi.get(id),
          editionsApi.volumes(id),
          editionsApi.highlights(id),
        ]);
        setEdition(e.data);
        setVolumes(splitEditionVolumes(v.data ?? []).shelf);
        setSaved(h.data);
        setDraft(h.data);
      } catch (err: unknown) {
        setLoadFailed(true);
        setFailure({ key: 'highlights.loadFailed', cause: err });
      } finally {
        setIsLoading(false);
      }
    };
    void load();
  }, [id]);

  useEffect(() => {
    if (pickVolume === '') return;
    // Ответ прежнего тома, пришедший позже ответа нового, не должен
    // перезаписать список глав: иначе глава одного тома уехала бы в
    // черновик с координатами другого.
    let ignore = false;
    const load = async () => {
      try {
        const { data } = await chaptersApi.list(Number(pickVolume));
        if (!ignore) setChapters(pickableChapters(data ?? []));
      } catch (err: unknown) {
        if (!ignore) setFailure({ key: 'highlights.chaptersFailed', cause: err });
      }
    };
    void load();
    return () => {
      ignore = true;
    };
  }, [pickVolume]);

  if (id === null) return <div className="error-message">{t('highlights.invalidEdition')}</div>;
  if (isLoading) return <div className="loading-state">{t('highlights.loading')}</div>;

  if (loadFailed) {
    return (
      <div className="highlights-edit">
        <div className="error-message">{error}</div>
      </div>
    );
  }

  const dirty = JSON.stringify(payload(draft)) !== JSON.stringify(payload(saved));
  const full = draft.length >= MAX_HIGHLIGHTS;

  // Смена тома сбрасывает выбор главы здесь, а не в эффекте: setState в
  // эффекте запрещён правилом react-hooks/set-state-in-effect.
  const changeVolume = (value: string) => {
    setPickVolume(value);
    setPickChapter('');
    setChapters([]);
  };

  const add = () => {
    const volume = volumes.find((v) => v.id === Number(pickVolume));
    const picked = chapters.find((x) => x.chapter.id === Number(pickChapter))?.chapter;
    if (!volume || !picked) return;
    if (draft.some((h) => h.chapter_id === picked.id)) {
      setFailure({ key: 'highlights.duplicate' });
      return;
    }
    setFailure(null);
    setDraft([
      ...draft,
      {
        chapter_id: picked.id,
        chapter_slug: picked.slug ?? '',
        chapter_title: picked.title,
        work_id: volume.id,
        work_slug: volume.slug ?? '',
        volume_number: volume.volume_number ?? null,
        volume_part: volume.volume_part ?? null,
        volume_order_only: volume.volume_order_only,
        label: '',
      },
    ]);
    setPickChapter('');
  };

  const move = (at: number, by: -1 | 1) => {
    const next = [...draft];
    [next[at], next[at + by]] = [next[at + by], next[at]];
    setDraft(next);
  };

  const save = async () => {
    setIsSaving(true);
    setFailure(null);
    try {
      const { data } = await editionsApi.saveHighlights(id, payload(draft));
      setSaved(data);
      setDraft(data);
      toast.success(t('highlights.saved'));
    } catch (err: unknown) {
      setFailure({ key: 'highlights.saveFailed', cause: err });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="highlights-edit">
      {edition && (
        <Link to={editionPath(edition)} className="back-link">
          ← {edition.title}
        </Link>
      )}
      <h1>{t('highlights.heading')}</h1>

      <section aria-label={t('highlights.preview')} className="highlights-edit-preview">
        <EditionHighlights highlights={draft} />
        {draft.length === 0 && <p>{t('highlights.empty')}</p>}
      </section>

      {error && <div className="error-message">{error}</div>}

      <ol className="highlights-edit-list">
        {draft.map((h, at) => {
          const name = highlightLabel(h);
          return (
            <li key={h.chapter_id} className="highlights-edit-item">
              <label>
                <span className="visually-hidden">{t('highlights.caption', { name })}</span>
                <input
                  type="text"
                  value={h.label}
                  maxLength={80}
                  placeholder={chapterLabel(h.chapter_title)}
                  onChange={(e) =>
                    setDraft(draft.map((x, i) => (i === at ? { ...x, label: e.target.value } : x)))
                  }
                />
              </label>
              <span className="highlights-edit-source">
                {highlightCoordinate(h, translateCommon)} · {h.chapter_title}
              </span>
              <span className="highlights-edit-buttons">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={at === 0}
                  aria-label={t('form.moveUp', { name })}
                  onClick={() => move(at, -1)}
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={at === draft.length - 1}
                  aria-label={t('form.moveDown', { name })}
                  onClick={() => move(at, 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  aria-label={t('form.removeNamed', { name })}
                  onClick={() => setDraft(draft.filter((_, i) => i !== at))}
                >
                  ×
                </button>
              </span>
            </li>
          );
        })}
      </ol>

      <fieldset className="highlights-edit-add">
        <legend>{t('highlights.addWork')}</legend>
        {/* Подпись отдельно от select, а не обёрткой: обёрнутая метка вбирает
            в своё имя и текст всех опций. */}
        <label htmlFor="highlights-volume">{t('highlights.volume')}</label>
        <select
          id="highlights-volume"
          value={pickVolume}
          onChange={(e) => changeVolume(e.target.value)}
        >
          <option value="">{t('highlights.selectVolume')}</option>
          {volumes.map((v) => {
            const label = volumeLabel(v, translateCommon);
            return (
              <option key={v.id} value={v.id}>
                {`${volumeName(v, translateCommon)}${label ? `. ${label}` : ''}`}
              </option>
            );
          })}
        </select>
        <label htmlFor="highlights-chapter">{t('highlights.chapter')}</label>
        <select
          id="highlights-chapter"
          value={pickChapter}
          disabled={chapters.length === 0}
          onChange={(e) => setPickChapter(e.target.value)}
        >
          <option value="">{t('highlights.selectChapter')}</option>
          {chapters.map(({ chapter, depth }) => (
            <option key={chapter.id} value={chapter.id}>
              {`${'  '.repeat(depth)}${chapterLabel(chapter.title)}`}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={full || pickChapter === ''}
          onClick={add}
        >
          {t('highlights.add')}
        </button>
        {full && (
          <p className="highlights-edit-note">{t('highlights.limit', { count: MAX_HIGHLIGHTS })}</p>
        )}
      </fieldset>

      <button
        type="button"
        className="btn btn-primary"
        disabled={!dirty || isSaving}
        onClick={() => void save()}
      >
        {t('work.save')}
      </button>
    </div>
  );
};
