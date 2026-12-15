import type { CollectionMeeting, CollectionQuestion } from '../types';

export function meetingQuestions(meeting: CollectionMeeting): CollectionQuestion[] {
  return (
    meeting.questions ?? (meeting.question ? [{ id: 0, text: meeting.question, item_ids: [] }] : [])
  );
}
