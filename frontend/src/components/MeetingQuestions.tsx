import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { Collection, CollectionEntry, CollectionMeeting } from '../types';
import { meetingQuestions } from '../utils/meetingQuestions';
import { collectionReadPath } from '../utils/paths';
import './MeetingQuestions.css';

export function MeetingQuestions({
  collection,
  meeting,
  items,
  itemId,
}: {
  collection: Collection;
  meeting: CollectionMeeting;
  items: CollectionEntry[];
  itemId?: number;
}) {
  const { t } = useTranslation('collections');
  const questions = meetingQuestions(meeting)
    .map((question, index) => ({ ...question, number: index + 1 }))
    .filter(
      (question) =>
        itemId === undefined ||
        question.item_ids.length === 0 ||
        question.item_ids.includes(itemId),
    );

  if (questions.length === 0) return null;
  const list = (
    <ol className="meeting-questions">
      {questions.map((question) => (
        <li key={question.id || question.number} value={question.number}>
          <div className="meeting-question-text">{question.text}</div>
          {question.item_ids.length > 0 && (
            <ul className="meeting-question-sources">
              {items
                .filter((item) => question.item_ids.includes(item.id))
                .map((item) => (
                  <li key={item.id}>
                    {item.unavailable || item.broken ? (
                      t('sourceUnavailable')
                    ) : item.id === itemId ? (
                      item.title
                    ) : (
                      <Link to={collectionReadPath(collection, item.id)}>{item.title}</Link>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );

  if (itemId === undefined) {
    return (
      <>
        <h3>{t('meeting.questions')}</h3>
        {list}
      </>
    );
  }
  return (
    <details className="reading-meeting-questions">
      <summary className="btn btn-secondary btn-sm">{t('meeting.questionsForText')}</summary>
      <div className="reading-meeting-questions-panel">{list}</div>
    </details>
  );
}
