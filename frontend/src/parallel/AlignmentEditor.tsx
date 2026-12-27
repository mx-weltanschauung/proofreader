import { type Alignment, type Axis, type Knot } from './alignment';
import { draftEntries, entryAxes, type EditKind, type Entry, type Picking } from './draft';

const editLabels: Record<EditKind, string> = {
  point: 'Опорная точка',
  start: 'Начало общего текста',
  end: 'Конец общего текста',
  'gap-a': 'Участок без пары',
  'gap-b': 'Участок без пары',
};

type Props = {
  map: Alignment;
  labels: Record<Axis, string>;
  order: [Axis, Axis];
  draft?: Picking;
  error?: string;
  suggestions?: Knot[];
  onBegin: (kind: EditKind, entry?: Entry) => void;
  onPick: (axis: Axis) => void;
  onCommit: () => void;
  onCancel: () => void;
  onBack?: () => void;
  onGo: (knot: Knot) => void;
  onRemove: (entry: Entry) => void;
  onSuggest?: (knot: Knot) => void;
  onUndo?: () => void;
  onReset?: () => void;
  onPropose?: () => void;
  onStep?: (axis: Axis, direction: -1 | 1) => void;
  excerpt: (axis: Axis, at: number) => string;
};

export function AlignmentEditor(props: Props) {
  const { draft, labels, order, excerpt } = props;
  if (draft) {
    const axes = entryAxes(draft.kind, order);
    const step = draft.picks.length;
    const axis = axes[step];
    const gap = axes.length === 3;
    return (
      <div className="parallel-editor" aria-label="Сопоставить места">
        <strong>{editLabels[draft.kind]}</strong>
        <ol className="parallel-picks">
          {axes.map((side, i) => (
            <li key={i}>
              <span>
                {labels[side]}
                {gap && i < 2 ? (i === 0 ? ' · начало участка' : ' · конец участка') : ''}
              </span>
              {draft.picks[i] !== undefined && <q>{excerpt(side, draft.picks[i])}</q>}
            </li>
          ))}
        </ol>
        {axis && (
          <div className="parallel-editor-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => props.onStep?.(axis, -1)}
            >
              Предыдущий абзац
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => props.onStep?.(axis, 1)}
            >
              Следующий абзац
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onPointerDown={(event) => {
                if (event.pointerType === 'mouse') event.preventDefault();
              }}
              onClick={() => props.onPick(axis)}
            >
              Выбрать место
            </button>
          </div>
        )}
        {props.error && <p role="alert">{props.error}</p>}
        <div className="parallel-editor-actions">
          {!axis && (
            <button className="btn btn-primary btn-sm" type="button" onClick={props.onCommit}>
              Связать места
            </button>
          )}
          {step > 0 && (
            <button className="btn btn-secondary btn-sm" type="button" onClick={props.onBack}>
              Изменить последний выбор
            </button>
          )}
          <button className="btn btn-secondary btn-sm" type="button" onClick={props.onCancel}>
            Отмена
          </button>
        </div>
      </div>
    );
  }
  const entries = draftEntries(props.map);
  return (
    <details className="parallel-editor">
      <summary>Соответствия ({entries.length})</summary>
      <div className="parallel-editor-actions">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => props.onBegin('start')}
        >
          Начало общего текста
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => props.onBegin('end')}
        >
          Конец общего текста
        </button>
        {order.map((axis, i) => (
          <button
            key={axis}
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => props.onBegin(axis === 'a' ? 'gap-a' : 'gap-b')}
          >
            Участок без пары {i === 0 ? 'в первой публикации' : 'во второй публикации'}
          </button>
        ))}
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={!props.onUndo}
          onClick={props.onUndo}
        >
          Отменить последнее изменение
        </button>
        {props.onReset && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={props.onReset}>
            Сбросить мои настройки
          </button>
        )}
      </div>
      {props.onPropose && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={props.onPropose}>
          Предложить соответствия
        </button>
      )}
      {entries.length > 0 && (
        <ul className="parallel-editor-list">
          {entries.map(({ knots, ...entry }) => (
            <li key={`${entry.kind}/${entry.index ?? ''}`}>
              <strong>{editLabels[entry.kind]}</strong>
              <span>{order.map((axis) => excerpt(axis, knots[0][axis])).join(' ↔ ')}</span>
              {knots[1] && (
                <span>
                  Конец участка · {order.map((axis) => excerpt(axis, knots[1][axis])).join(' ↔ ')}
                </span>
              )}
              <div className="parallel-editor-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => props.onGo(knots[0])}
                >
                  Перейти
                </button>
                {knots[1] && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => props.onGo(knots[1])}
                  >
                    К концу участка
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => props.onBegin(entry.kind, entry)}
                >
                  Переместить
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => props.onRemove(entry)}
                >
                  Удалить
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!!props.suggestions?.length && (
        <details>
          <summary>Подсказки по числам ({props.suggestions.length})</summary>
          <ul className="parallel-editor-list">
            {props.suggestions.map((knot) => (
              <li key={`${knot.a}/${knot.b}`}>
                <span>{order.map((axis) => excerpt(axis, knot[axis])).join(' ↔ ')}</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => props.onSuggest?.(knot)}
                >
                  Проверить места
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </details>
  );
}
