import { useRef, useState } from 'react';
import type {
  Collection,
  CollectionEntry,
  CollectionProgramInput,
  CollectionQuestion,
} from '../types';
import { meetingQuestions } from '../utils/meetingQuestions';
import { sourceLabel } from '../utils/sourceLabel';

type QuestionDraft = CollectionQuestion & { key: string; general: boolean };

type MeetingDraft = {
  key: number;
  id?: number;
  title: string;
  questions: QuestionDraft[];
  entries: CollectionEntry[];
};

function move<T>(list: T[], index: number, offset: -1 | 1): T[] {
  const next = index + offset;
  if (next < 0 || next >= list.length) return list;
  const result = [...list];
  [result[index], result[next]] = [result[next], result[index]];
  return result;
}

function OrderButtons({
  title,
  index,
  count,
  onMove,
}: {
  title: string;
  index: number;
  count: number;
  onMove: (offset: -1 | 1) => void;
}) {
  return (
    <div className="program-order">
      <button
        type="button"
        className="arrow-button"
        aria-label={`Переместить «${title}» вверх`}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="arrow-button"
        aria-label={`Переместить «${title}» вниз`}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        ↓
      </button>
    </div>
  );
}

export function CollectionProgramForm({
  collection,
  onSave,
  onCancel,
}: {
  collection: Collection;
  onSave: (input: CollectionProgramInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [meetings, setMeetings] = useState<MeetingDraft[]>(() =>
    (collection.meetings ?? []).map((meeting) => ({
      key: meeting.position,
      id: meeting.id,
      title: meeting.title,
      questions: meetingQuestions(meeting).map((question, index) => ({
        ...question,
        key: `initial-${index}`,
        general: question.item_ids.length === 0,
      })),
      entries: (collection.items ?? []).filter(
        (entry) => entry.meeting_position === meeting.position,
      ),
    })),
  );
  const [unassigned, setUnassigned] = useState(() =>
    (collection.items ?? []).filter((entry) => entry.meeting_position === undefined),
  );
  const nextKey = useRef(meetings.length + 1);
  const nextQuestionKey = useRef(0);
  const [affected, setAffected] = useState<string[]>([]);
  const missingLinks = meetings.some(({ questions }) =>
    questions.some((question) => !question.general && question.item_ids.length === 0),
  );
  const [saving, setSaving] = useState(false);
  const [revision] = useState(collection.program_revision ?? 0);

  function updateMeeting(key: number, change: Partial<Omit<MeetingDraft, 'key'>>) {
    setMeetings((current) =>
      current.map((meeting) => (meeting.key === key ? { ...meeting, ...change } : meeting)),
    );
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (missingLinks) return;
    setSaving(true);
    try {
      await onSave({
        revision,
        questions_version: 1,
        meetings: meetings.map(({ id, title, questions, entries }) => ({
          ...(id === undefined ? {} : { id }),
          title,
          questions: questions.map(({ id: questionId, text, item_ids }) => ({
            id: questionId,
            text,
            item_ids,
          })),
          item_ids: entries.map(({ id }) => id),
        })),
        unassigned_item_ids: unassigned.map(({ id }) => id),
      });
    } finally {
      setSaving(false);
    }
  };

  function renderEntries(entries: CollectionEntry[], meetingKey = 0) {
    if (entries.length === 0) return null;

    const updateEntries = (key: number, nextEntries: CollectionEntry[]) => {
      if (key === 0) setUnassigned(nextEntries);
      else updateMeeting(key, { entries: nextEntries });
    };

    return (
      <ol className="composition-list program-entries">
        {entries.map((entry, index) => {
          const title = entry.unavailable ? 'Источник недоступен' : entry.title;
          return (
            <li className="composition-row" key={entry.id}>
              <OrderButtons
                title={title}
                index={index}
                count={entries.length}
                onMove={(offset) => updateEntries(meetingKey, move(entries, index, offset))}
              />
              <div className="composition-body">
                <div className="composition-head">
                  <span className="composition-title">{title}</span>
                  {entry.source && <span className="composition-source">{sourceLabel(entry)}</span>}
                </div>
                {meetings.length > 0 && (
                  <div className="form-group program-assignment">
                    <label htmlFor={`program-item-${entry.id}`}>Занятие для «{title}»</label>
                    <select
                      id={`program-item-${entry.id}`}
                      value={meetingKey}
                      onChange={(event) => {
                        const key = Number(event.target.value);
                        const destination = meetings.find((meeting) => meeting.key === key);
                        const source = meetings.find((meeting) => meeting.key === meetingKey);
                        const remaining = entries.filter((item) => item.id !== entry.id);
                        if (source) {
                          setAffected(
                            source.questions.flatMap((question, index) =>
                              question.item_ids.includes(entry.id)
                                ? [`${source.title} · Вопрос ${index + 1}`]
                                : [],
                            ),
                          );
                          updateMeeting(meetingKey, {
                            entries: remaining,
                            questions: source.questions.map((question) => ({
                              ...question,
                              item_ids: question.item_ids.filter((id) => id !== entry.id),
                            })),
                          });
                        } else {
                          updateEntries(meetingKey, remaining);
                        }
                        updateEntries(key, [...(destination?.entries ?? unassigned), entry]);
                      }}
                    >
                      <option value={0}>Вне занятий</option>
                      {meetings.map((meeting, i) => (
                        <option key={meeting.key} value={meeting.key}>
                          {i + 1}. {meeting.title.trim() || 'Без названия'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="collection-program-form">
      <fieldset disabled={saving}>
        {meetings.map((meeting, index) => (
          <section key={meeting.key} className="program-meeting">
            <div className="program-meeting-actions">
              <h3>Занятие {index + 1}</h3>
              <OrderButtons
                title={meeting.title.trim() || `Занятие ${index + 1}`}
                index={index}
                count={meetings.length}
                onMove={(offset) => setMeetings((current) => move(current, index, offset))}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setUnassigned((current) => [...current, ...meeting.entries]);
                  setMeetings((current) => current.filter(({ key }) => key !== meeting.key));
                }}
              >
                Удалить занятие
              </button>
            </div>
            <div className="form-group">
              <label htmlFor={`program-title-${meeting.key}`}>Название занятия</label>
              <input
                id={`program-title-${meeting.key}`}
                value={meeting.title}
                required
                onChange={(event) => updateMeeting(meeting.key, { title: event.target.value })}
              />
            </div>
            {meeting.questions.map((question, questionIndex) => {
              const label = `Вопрос ${questionIndex + 1}`;
              const fieldId = `program-question-${meeting.key}-${question.key}`;
              const update = (change: Partial<QuestionDraft>) =>
                updateMeeting(meeting.key, {
                  questions: meeting.questions.map((other) =>
                    other.key === question.key ? { ...other, ...change } : other,
                  ),
                });
              return (
                <div key={question.key} className="program-question">
                  <div className="program-meeting-actions">
                    <label htmlFor={fieldId}>{label}</label>
                    <OrderButtons
                      title={label}
                      index={questionIndex}
                      count={meeting.questions.length}
                      onMove={(offset) =>
                        updateMeeting(meeting.key, {
                          questions: move(meeting.questions, questionIndex, offset),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        updateMeeting(meeting.key, {
                          questions: meeting.questions.filter(
                            (other) => other.key !== question.key,
                          ),
                        })
                      }
                    >
                      Удалить вопрос
                    </button>
                  </div>
                  <textarea
                    id={fieldId}
                    rows={2}
                    required
                    value={question.text}
                    onChange={(event) => update({ text: event.target.value })}
                  />
                  <label htmlFor={`${fieldId}-scope`}>К каким текстам</label>
                  <select
                    id={`${fieldId}-scope`}
                    value={question.general ? 'general' : 'linked'}
                    onChange={(event) =>
                      update({ general: event.target.value === 'general', item_ids: [] })
                    }
                  >
                    <option value="general">Ко всему занятию</option>
                    <option value="linked">К выбранным текстам</option>
                  </select>
                  {!question.general && (
                    <>
                      {meeting.entries.map((entry) => (
                        <label key={entry.id} className="program-question-item">
                          <input
                            type="checkbox"
                            checked={question.item_ids.includes(entry.id)}
                            onChange={(event) =>
                              update({
                                item_ids: event.target.checked
                                  ? [...question.item_ids, entry.id]
                                  : question.item_ids.filter((id) => id !== entry.id),
                              })
                            }
                          />
                          {entry.unavailable || entry.broken ? 'Источник недоступен' : entry.title}
                        </label>
                      ))}
                      {question.item_ids.length === 0 && (
                        <p role="status">Выберите текст или сделайте вопрос общим.</p>
                      )}
                    </>
                  )}
                </div>
              );
            })}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                const key = `new-${nextQuestionKey.current++}`;
                updateMeeting(meeting.key, {
                  questions: [
                    ...meeting.questions,
                    { key, id: 0, text: '', item_ids: [], general: true },
                  ],
                });
              }}
            >
              Добавить вопрос
            </button>
            {renderEntries(meeting.entries, meeting.key)}
          </section>
        ))}
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            const key = nextKey.current++;
            setMeetings((current) => [
              ...current,
              { key, id: 0, title: '', questions: [], entries: [] },
            ]);
          }}
        >
          Добавить занятие
        </button>
        {unassigned.length > 0 && (
          <section className="program-unassigned">
            <h3>Тексты вне занятий</h3>
            {renderEntries(unassigned)}
          </section>
        )}
        {affected.length > 0 && (
          <p role="status">После переноса изменились связи с текстами: {affected.join('; ')}.</p>
        )}
        <div className="form-actions">
          <button type="button" className="cancel-button" onClick={onCancel}>
            Отмена
          </button>
          <button type="submit" className="submit-button" disabled={missingLinks}>
            {saving ? 'Сохранение…' : 'Сохранить программу'}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
