import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation('collections');
  return (
    <div className="program-order">
      <button
        type="button"
        className="arrow-button"
        aria-label={t('form.moveUp', { title })}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="arrow-button"
        aria-label={t('form.moveDown', { title })}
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
  const { t, i18n } = useTranslation('collections');
  const number = new Intl.NumberFormat(i18n.language);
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
  const [affected, setAffected] = useState<{ title: string; position: number }[]>([]);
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
          const title = entry.unavailable ? t('sourceUnavailable') : entry.title;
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
                  {entry.source && (
                    <span className="composition-source">{sourceLabel(entry, t)}</span>
                  )}
                </div>
                {meetings.length > 0 && (
                  <div className="form-group program-assignment">
                    <label htmlFor={`program-item-${entry.id}`}>
                      {t('program.assignment', { title })}
                    </label>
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
                                ? [{ title: source.title, position: index + 1 }]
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
                      <option value={0}>{t('program.unassigned')}</option>
                      {meetings.map((meeting, i) => (
                        <option key={meeting.key} value={meeting.key}>
                          {number.format(i + 1)}. {meeting.title.trim() || t('program.untitled')}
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
              <h3>
                {t('program.session')}
                {index + 1}
              </h3>
              <OrderButtons
                title={meeting.title.trim() || t('program.sessionNumber', { position: index + 1 })}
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
                {t('program.deleteSession')}
              </button>
            </div>
            <div className="form-group">
              <label htmlFor={`program-title-${meeting.key}`}>{t('program.sessionTitle')}</label>
              <input
                id={`program-title-${meeting.key}`}
                value={meeting.title}
                required
                onChange={(event) => updateMeeting(meeting.key, { title: event.target.value })}
              />
            </div>
            {meeting.questions.map((question, questionIndex) => {
              const label = t('program.questionNumber', { position: questionIndex + 1 });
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
                      {t('program.deleteQuestion')}
                    </button>
                  </div>
                  <textarea
                    id={fieldId}
                    rows={2}
                    required
                    value={question.text}
                    onChange={(event) => update({ text: event.target.value })}
                  />
                  <label htmlFor={`${fieldId}-scope`}>{t('program.questionScope')}</label>
                  <select
                    id={`${fieldId}-scope`}
                    value={question.general ? 'general' : 'linked'}
                    onChange={(event) =>
                      update({ general: event.target.value === 'general', item_ids: [] })
                    }
                  >
                    <option value="general">{t('program.wholeSession')}</option>
                    <option value="linked">{t('program.selectedTexts')}</option>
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
                          {entry.unavailable || entry.broken ? t('sourceUnavailable') : entry.title}
                        </label>
                      ))}
                      {question.item_ids.length === 0 && (
                        <p role="status">{t('program.chooseText')}</p>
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
              {t('program.addQuestion')}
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
          {t('program.addSession')}
        </button>
        {unassigned.length > 0 && (
          <section className="program-unassigned">
            <h3>{t('outsideMeetings')}</h3>
            {renderEntries(unassigned)}
          </section>
        )}
        {affected.length > 0 && (
          <p role="status">
            {t('program.affected', {
              questions: affected
                .map(({ title, position }) => t('program.affectedQuestion', { title, position }))
                .join(', '),
            })}
          </p>
        )}
        <div className="form-actions">
          <button type="button" className="cancel-button" onClick={onCancel}>
            {t('form.cancel')}
          </button>
          <button type="submit" className="submit-button" disabled={missingLinks}>
            {saving ? t('form.saving') : t('program.save')}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
