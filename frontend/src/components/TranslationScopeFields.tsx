import { useTranslation } from 'react-i18next';
import type { Place } from '../services/translations';

export type ChapterChoice = { id: number; label: string };

export function TranslationScopeFields({
  chapters,
  value,
  onChange,
}: {
  chapters: ChapterChoice[];
  value: Place;
  onChange: (value: Place) => void;
}) {
  const { t } = useTranslation('translations');
  const byChapter = value.chapter_id !== undefined;
  return (
    <div className="translation-fields">
      <label>
        {t('scope')}
        <select
          value={byChapter ? 'chapter' : 'range'}
          onChange={(event) =>
            onChange(event.target.value === 'chapter' ? { chapter_id: chapters[0]?.id ?? 0 } : {})
          }
        >
          <option value="range">{t('scopeByPage')}</option>
          <option value="chapter" disabled={!chapters.length && !byChapter}>
            {t('scopeByChapter')}
          </option>
        </select>
      </label>
      {byChapter ? (
        <label>
          {t('chapter')}
          <select
            required
            value={value.chapter_id}
            onChange={(event) => onChange({ chapter_id: Number(event.target.value) })}
          >
            {chapters.map((chapter) => (
              <option key={chapter.id} value={chapter.id}>
                {chapter.label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label>
            {t('firstPage')}
            <input
              required
              type="number"
              value={value.from ?? ''}
              onChange={(event) =>
                onChange({
                  ...value,
                  from: event.target.valueAsNumber || (event.target.value === '0' ? 0 : undefined),
                })
              }
            />
          </label>
          <label>
            {t('lastPage')}
            <input
              required
              type="number"
              min={value.from}
              value={value.to ?? ''}
              onChange={(event) =>
                onChange({
                  ...value,
                  to: event.target.value ? event.target.valueAsNumber : undefined,
                })
              }
            />
          </label>
        </>
      )}
    </div>
  );
}
