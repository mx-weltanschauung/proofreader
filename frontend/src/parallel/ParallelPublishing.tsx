import type { Alignment, Axis } from './alignment';
import { draftEntries } from './draft';
import type { StaleEntry } from './useParallelMap';

export function EntryReview({
  current,
  draft,
  excerpt,
  order,
  stale,
  needsReview,
}: {
  current?: Alignment;
  draft: Alignment;
  excerpt: (axis: Axis, at: number) => string;
  order: [Axis, Axis];
  stale: StaleEntry[];
  needsReview: boolean;
}) {
  const entries = draftEntries(draft);
  const known = current ? draftEntries(current) : [];
  const content = ({ kind, knots }: (typeof entries)[number]) => JSON.stringify([kind, knots]);
  const active = new Set(entries.map(content));
  const published = new Set(known.map(content));
  const removed = known.filter((entry) => !active.has(content(entry)));
  const added = entries.filter((entry) => !published.has(content(entry)));
  const describe = ({ knots }: (typeof entries)[number]) =>
    knots.map((knot) => order.map((axis) => excerpt(axis, knot[axis])).join(' ↔ ')).join(' → ');

  return (
    <div className="parallel-review" aria-label="Изменения общей карты">
      {needsReview && <p>Прежняя карта будет заменена целиком. Диапазон публикации изменился.</p>}
      {!entries.length && <p>Общая карта будет очищена.</p>}
      {added.length > 0 && (
        <>
          <strong>Добавятся места</strong>
          <ul>
            {added.map((entry) => (
              <li key={content(entry)}>{describe(entry)}</li>
            ))}
          </ul>
        </>
      )}
      {(removed.length > 0 || stale.length > 0) && (
        <>
          <strong>Будут удалены</strong>
          <ul>
            {removed.map((entry) => (
              <li key={content(entry)}>{describe(entry)}</li>
            ))}
            {stale.map((entry) => (
              <li key={entry.id}>{entry.label}</li>
            ))}
          </ul>
        </>
      )}
      {entries.length} соответствий в новой карте.
    </div>
  );
}
