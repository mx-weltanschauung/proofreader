import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { canEdit, useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { ReadingPane, type PaneData, type PaneHandle } from '../parallel/ReadingPane';
import { chaptersApi, worksApi } from '../services/api';
import {
  availableForParallel,
  compositionPath,
  compositionsApi,
  type Composition,
  type CompositionMember,
} from '../services/compositions';
import { parallelMapsApi, type ParallelMap } from '../services/parallelMaps';
import { apiErrorStatus } from '../utils/apiError';
import {
  addressAlignment,
  sharedAlignment,
  useParallelMap,
  useResolvedMap,
  type StaleEntry,
  type ResolvedMap,
} from '../parallel/useParallelMap';
import { EntryReview } from '../parallel/ParallelPublishing';
import { useDraftNavigation } from '../parallel/useDraftNavigation';
import { parallelPath } from '../utils/paths';
import { AlignmentEditor } from '../parallel/AlignmentEditor';
import {
  buildAlignment,
  type Alignment,
  type Axis,
  type Knot,
  type Projection,
} from '../parallel/alignment';
import {
  editDraft,
  emptyAlignment,
  entryAxes,
  draftEntries,
  pairedPicks,
  removeEntry,
  type EditKind,
  type Entry,
  type Picking,
} from '../parallel/draft';
import { proposeAlignment } from '../parallel/proposeAlignment';
import { suggestPairs } from '../parallel/suggestions';
import { blockAt, positionOf, rangeAt } from '../parallel/textIndex';
import { positionAtGuide } from '../parallel/geometry';
import { useLinkedScroll, type PassedGap } from '../parallel/useLinkedScroll';
import './ParallelReading.css';

function idOf(value: string | null | undefined): number {
  return value && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value))
    ? Number(value)
    : 0;
}

function ChapterPane({
  member,
  onReady,
  onGesture,
}: {
  member: CompositionMember;
  onReady: (id: number, pane: PaneHandle | undefined) => void;
  onGesture?: (id: number) => void;
}) {
  const { id, work_id } = member.publication;
  const [result, setResult] = useState<PaneData | 'failed'>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const query = new AbortController();
    void Promise.all([
      worksApi.get(work_id, query.signal),
      chaptersApi.listPages(work_id, id, query.signal),
    ]).then(
      ([work, response]) => {
        if (!query.signal.aborted) setResult({ work: work.data, response: response.data });
      },
      () => {
        if (!query.signal.aborted) setResult('failed');
      },
    );
    return () => query.abort();
  }, [work_id, id, attempt]);
  return (
    <ReadingPane
      member={member}
      onReady={onReady}
      onGesture={onGesture}
      failed={result === 'failed'}
      data={result === 'failed' ? undefined : result}
      onRetry={() => {
        setResult(undefined);
        setAttempt((n) => n + 1);
      }}
    />
  );
}

function ParallelPair({
  id,
  left,
  right,
  staff,
}: {
  id: number;
  left: number;
  right: number;
  staff: boolean;
}) {
  const navigate = useNavigate();
  const [card, setCard] = useState<Composition | 'failed'>();
  const [attempt, setAttempt] = useState(0);
  const valid = id > 0 && left > 0 && right > 0 && left !== right;
  useDocumentTitle('Параллельное чтение');
  useEffect(() => {
    if (!valid) return;
    const query = new AbortController();
    void compositionsApi.get(id, query.signal).then(
      ({ data }) => {
        if (!query.signal.aborted) setCard(data);
      },
      () => {
        if (!query.signal.aborted) setCard('failed');
      },
    );
    return () => query.abort();
  }, [id, valid, attempt]);
  const find = (chapter: number) =>
    card && card !== 'failed'
      ? card.publications.find(
          (member) => member.publication.id === chapter && availableForParallel(member),
        )
      : undefined;
  const a = find(left);
  const b = find(right);
  const aID = Math.min(left, right);
  const bID = Math.max(left, right);
  const [unavailable, setUnavailable] = useState(false);
  const [textEpoch, setTextEpoch] = useState(0);
  const refreshCard = useCallback(() => {
    setUnavailable(true);
    setCard(undefined);
    setAttempt((n) => n + 1);
  }, []);
  const [panes, setPanes] = useState<Record<number, PaneHandle | undefined>>({});
  const reloadTexts = useCallback(() => {
    setPanes({});
    setTextEpoch((n) => n + 1);
  }, []);
  const { load, publish, retry } = useParallelMap(
    id,
    aID,
    bID,
    Boolean(a && b) && !unavailable,
    refreshCard,
    reloadTexts,
  );
  const wire = load && 'map' in load ? load.map : undefined;
  const loadError = load && 'error' in load ? load.error : undefined;

  const order: [Axis, Axis] = left === aID ? ['a', 'b'] : ['b', 'a'];
  const ready = useCallback(
    (chapter: number, pane: PaneHandle | undefined) =>
      setPanes((current) => ({ ...current, [chapter]: pane })),
    [],
  );
  const paneA = panes[aID];
  const paneB = panes[bID];
  const [history, setHistory] = useState<Alignment[]>([]);
  const resolved = useResolvedMap(wire, paneA?.index, paneB?.index);
  const [rebasing, setRebasing] = useState<ParallelMap>();
  const [lostDuringReload, setLostDuringReload] = useState<StaleEntry[]>([]);
  const resolvedDataStale = resolved?.data.stale ?? [];
  const [reviewed, setReviewed] = useState<string[]>([]);
  const stale = [...resolvedDataStale, ...lostDuringReload];
  const pending = stale.filter((entry) => !reviewed.includes(entry.id));
  const blank = useMemo(() => emptyAlignment(), []);
  const published = resolved?.data.draft;
  const map = history[history.length - 1] ?? published ?? blank;
  const [picking, setPicking] = useState<Picking>();
  const [keyboardPick, setKeyboardPick] = useState<{ axis: Axis; at: number }>();
  const [passed, setPassed] = useState<PassedGap>();
  const [error, setError] = useState('');
  const [linked, setLinked] = useState(true);
  const [positionState, setPositionState] = useState<Projection['state']>('estimated');
  const [review, setReview] = useState(false);
  const [earlierDraft, setEarlierDraft] = useState<string[][]>([]);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [message, setMessage] = useState('');
  const operation = useRef<AbortController>();
  useEffect(() => () => operation.current?.abort(), []);
  const dirty = Boolean(history.length || picking || reviewed.length || rebasing);
  useDraftNavigation(dirty);

  const acceptRebased = useCallback((data: ResolvedMap) => {
    setHistory([data.draft ?? emptyAlignment()]);
    setLostDuringReload(data.stale.map((entry) => ({ ...entry, id: `draft-${entry.id}` })));
    setRebasing(undefined);
  }, []);
  useResolvedMap(rebasing, paneA?.index, paneB?.index, acceptRebased);
  const buildable = Boolean(
    resolved && !resolved.error && !rebasing && wire?.format === 1 && wire.status !== 'suspended',
  );
  const alignment = useMemo(
    () =>
      buildable && paneA && paneB
        ? buildAlignment(paneA.index.length, paneB.index.length, map)
        : undefined,
    [buildable, paneA, paneB, map],
  );
  const lostStart = stale.some((entry) => entry.id === 'start');
  const lostEnd = stale.some((entry) => entry.id === 'end');
  const shared = useMemo(() => sharedAlignment(map, lostStart, lostEnd), [map, lostStart, lostEnd]);
  const canLink = Boolean(shared && (published || history.length));
  const linkedNow = linked && !picking && canLink;
  const readingAlignment = useMemo(
    () =>
      buildable && paneA && paneB && shared
        ? buildAlignment(paneA.index.length, paneB.index.length, shared)
        : undefined,
    [buildable, paneA, paneB, shared],
  );
  const suggestions = useMemo(
    () => (buildable && paneA && paneB ? suggestPairs(paneA.index, paneB.index, map) : []),
    [buildable, paneA, paneB, map],
  );
  const { controller, active } = useLinkedScroll(
    paneA,
    paneB,
    readingAlignment,
    linkedNow,
    setPositionState,
    setPassed,
  );
  const swapState = useRef<{
    left: number;
    snapshot?: ReturnType<NonNullable<typeof controller.current>['snapshot']>;
    a?: number;
    b?: number;
    focus?: HTMLElement;
  }>();
  function swap() {
    swapState.current = {
      left,
      snapshot: controller.current?.snapshot(),
      a: paneA?.root.scrollTop,
      b: paneB?.root.scrollTop,
      focus: document.activeElement instanceof HTMLElement ? document.activeElement : undefined,
    };
    void navigate(parallelPath(id, right, left), { replace: true });
  }
  useLayoutEffect(() => {
    const state = swapState.current;
    if (!state || state.left === left) return;
    if (state.snapshot && controller.current) controller.current.restoreOrder(state.snapshot);
    else {
      paneA?.root.scrollTo?.({ top: state.a ?? 0 });
      paneB?.root.scrollTo?.({ top: state.b ?? 0 });
    }
    state.focus?.focus({ preventScroll: true });
    swapState.current = undefined;
  }, [left, paneA, paneB, controller]);
  const saved = useRef<{ a: number; b: number; active: Axis }>();
  const byAxis = { a: paneA, b: paneB };
  const labels = { a: find(aID)?.publication.title ?? '', b: find(bID)?.publication.title ?? '' };

  const excerpt = (axis: Axis, at: number) => {
    const pane = byAxis[axis];
    const block = pane && blockAt(pane.index, at);
    if (!block) return '';
    const from = Math.max(0, Math.round(at - block.start));
    const text = block.text.slice(from, from + 85);
    return text ? text + (from + 85 < block.text.length ? '…' : '') : block.text.slice(-85);
  };

  function begin(kind: EditKind, entry?: Entry, picks: number[] = []) {
    if (!paneA || !paneB) return;
    saved.current = { a: paneA.root.scrollTop, b: paneB.root.scrollTop, active: active.current };
    setError('');
    setMessage('');
    setKeyboardPick(undefined);
    setPicking({ kind, entry, picks });
  }

  function go(knot: Knot) {
    const leader = active.current;
    const second = leader === 'a' ? 'b' : 'a';
    controller.current?.goTo(second, knot[second]);
    controller.current?.goTo(leader, knot[leader]);
  }

  function pick(axis: Axis) {
    const pane = byAxis[axis];
    if (!pane || !picking) return;
    const selection = document.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
    const at =
      (keyboardPick?.axis === axis ? keyboardPick.at : undefined) ??
      (range && !range.collapsed ? positionOf(pane.index, range) : undefined) ??
      (() => {
        const approximate = controller.current?.position(axis);
        return approximate === undefined
          ? undefined
          : positionAtGuide(pane.root, pane.index, approximate);
      })();
    if (at === undefined) return;
    setKeyboardPick(undefined);
    setPicking({ ...picking, picks: [...picking.picks, Math.round(at)] });
  }

  function step(axis: Axis, direction: -1 | 1) {
    const pane = byAxis[axis];
    const position =
      keyboardPick?.axis === axis ? keyboardPick.at : controller.current?.position(axis);
    if (!pane || position === undefined) return;
    const blocks = pane.index.blocks;
    const at =
      direction === 1
        ? blocks.find((block) => block.start > position + 1)?.start
        : [...blocks].reverse().find((block) => block.start < position - 1)?.start;
    if (at !== undefined) {
      setKeyboardPick({ axis, at });
      controller.current?.goTo(axis, at);
    }
  }

  function cancel() {
    if (saved.current && paneA && paneB) {
      controller.current?.restore(saved.current);
    }
    setPicking(undefined);
    setKeyboardPick(undefined);
  }

  function commit() {
    if (!picking || !paneA || !paneB) return;
    const knots = pairedPicks(picking, order);
    try {
      const next = editDraft(
        map,
        picking.kind,
        knots,
        { a: paneA.index.length, b: paneB.index.length },
        picking.entry,
      );
      setHistory((previous) => [...previous, next]);
      setPicking(undefined);
      setLinked(true);
    } catch (failure) {
      const reason = failure instanceof Error ? failure.message : 'Не удалось связать места';
      const nearby = buildAlignment(paneA.index.length, paneB.index.length, map).nodes;
      const before = [...nearby].reverse().find((node) => node.a < knots[0].a);
      const after = nearby.find((node) => node.a >= knots[0].a);
      const limits = [before, after].flatMap((node) => (node ? [excerpt('b', node.b)] : []));
      setError(
        limits.length
          ? `${reason}. Соседние места в другой публикации\u00a0— ${limits.join(' / ')}.`
          : reason,
      );
    }
  }

  function reset() {
    setHistory([]);
    setReviewed([]);
    setLostDuringReload([]);
    setReview(false);
    setConflict(false);
    setEarlierDraft([]);
    setMessage('');
  }

  function propose() {
    if (!paneA || !paneB) return;
    const proposal = proposeAlignment(paneA.index, paneB.index, map);
    if (!proposal) {
      setMessage('Новых соответствий не найдено.');
      return;
    }
    setHistory((previous) => [...previous, proposal]);
    setLinked(true);
    setMessage(
      'Проверьте предложенные соответствия в списке. Карта пока действует только в этой вкладке.',
    );
  }

  function remove(entry: Entry) {
    if (!paneA || !paneB) return;
    const next = removeEntry(map, entry);
    try {
      buildAlignment(paneA.index.length, paneB.index.length, next);
      setHistory((previous) => [...previous, next]);
      setMessage('');
    } catch (failure) {
      setMessage(failure instanceof Error ? failure.message : 'Не удалось удалить соответствие');
    }
  }

  async function save() {
    if (
      !staff ||
      !wire?.source_token ||
      wire.revision === undefined ||
      !paneA ||
      !paneB ||
      !review ||
      pending.length ||
      saving ||
      conflict
    )
      return;
    const request = new AbortController();
    operation.current = request;
    setSaving(true);
    setMessage('');
    try {
      const entries = await addressAlignment(map, paneA.index, paneB.index);
      if (request.signal.aborted) return;
      const { data } = await parallelMapsApi.save(
        id,
        aID,
        bID,
        {
          ...entries,
          format: 1,
          revision: wire.revision,
          source_token: wire.source_token,
          ...(wire.status === 'needs_review' ? { replace_stale: true } : {}),
        },
        request.signal,
      );
      if (request.signal.aborted) return;
      publish(data);
      reset();
      setMessage('Карта сохранена');
    } catch (failure) {
      if (request.signal.aborted) return;
      const status = apiErrorStatus(failure);
      if (status === 409) {
        setConflict(true);
        setReview(false);
        setMessage('Карта или текст изменились. Ваш черновик сохранён в этой вкладке.');
      } else if (status === 404) {
        refreshCard();
      } else {
        setMessage(
          status
            ? 'Не удалось сохранить карту'
            : failure instanceof Error
              ? failure.message
              : 'Не удалось сохранить карту',
        );
      }
    } finally {
      if (!request.signal.aborted) setSaving(false);
    }
  }

  async function compareLatest() {
    if (!paneA || !paneB || saving) return;
    const request = new AbortController();
    operation.current = request;
    setSaving(true);
    try {
      const { data } = await parallelMapsApi.get(id, aID, bID, request.signal);
      if (request.signal.aborted) return;
      if (data.status !== 'suspended' && wire?.source_token !== data.source_token) {
        const { data: currentCard } = await compositionsApi.get(id, request.signal);
        if (request.signal.aborted) return;
        const refreshed = [left, right].map((chapter) =>
          currentCard.publications.find(
            (item) => item.publication.id === chapter && availableForParallel(item),
          ),
        );
        if (refreshed.some((item) => !item)) {
          refreshCard();
          return;
        }
        const sameSource = [a, b].every((previous, i) => {
          const next = refreshed[i];
          return (
            previous?.publication.work_id === next?.publication.work_id &&
            previous?.start_page === next?.start_page &&
            previous?.end_page === next?.end_page
          );
        });
        if (!sameSource || (data.status === 'needs_review' && wire?.status !== 'needs_review')) {
          // Coordinates from another source range need a new manual check.
          setEarlierDraft(
            draftEntries(map).map(({ knots }) =>
              knots.map((knot) => order.map((axis) => excerpt(axis, knot[axis])).join(' ↔ ')),
            ),
          );
          setHistory([]);
          setLostDuringReload([]);
          setReviewed([]);
          setCard(currentCard);
          reloadTexts();
          publish(data);
          setConflict(false);
          setReview(false);
          setMessage('Диапазон изменился. Расставьте соответствия по обновлённым текстам.');
          return;
        }
        const entries = await addressAlignment(map, paneA.index, paneB.index);
        if (request.signal.aborted) return;
        setRebasing({ ...entries, format: 1, status: 'ready' });
        setCard(currentCard);
        reloadTexts();
        setReviewed([]);
      }
      publish(data);
      setConflict(false);
      setReview(true);
      setMessage('Загрузили текущую карту. Проверьте, какие места изменятся при сохранении.');
    } catch (failure) {
      if (request.signal.aborted) return;
      if (apiErrorStatus(failure) === 404) refreshCard();
      else
        setMessage(
          apiErrorStatus(failure)
            ? 'Не удалось загрузить новую версию'
            : failure instanceof Error
              ? failure.message
              : 'Не удалось загрузить новую версию',
        );
    } finally {
      if (!request.signal.aborted) setSaving(false);
    }
  }

  useEffect(() => {
    if (!picking || !paneA || !paneB || typeof Highlight === 'undefined' || !CSS.highlights) return;
    const axes = entryAxes(picking.kind, left === aID ? ['a', 'b'] : ['b', 'a']);
    const ranges = picking.picks.flatMap((at, i) => {
      const index = (axes[i] === 'a' ? paneA : paneB).index;
      const range = rangeAt(index, at);
      const end = rangeAt(index, at + 16);
      if (range && end) range.setEnd(end.endContainer, end.endOffset);
      return range ? [range] : [];
    });
    CSS.highlights.set('parallel-selection', new Highlight(...ranges));
    return () => {
      CSS.highlights.delete('parallel-selection');
    };
  }, [picking, paneA, paneB, left, aID]);

  return (
    <section className="parallel-reading" aria-label="Параллельное чтение">
      <div className="parallel-toolbar">
        <div className="parallel-toolbar-row">
          <Link to={id ? compositionPath(id) : '/catalog?mode=compositions'}>← К произведению</Link>
          {alignment?.nodes.length ? (
            <>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                aria-pressed={linkedNow}
                onClick={() => setLinked((value) => !value)}
                disabled={Boolean(picking) || !canLink}
              >
                {linkedNow ? 'Прокрутка связана' : 'Связать прокрутку'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={Boolean(picking) || review || saving}
                onClick={() => begin('point')}
              >
                Сопоставить места
              </button>
              <span className="parallel-status" role="status">
                {linkedNow &&
                positionState !== 'outside' &&
                passed &&
                shared?.gaps.includes(passed.gap) ? (
                  <button
                    type="button"
                    className="parallel-gap-jump"
                    onClick={() => {
                      setLinked(false);
                      setPassed(undefined);
                      controller.current?.goTo(passed.axis, passed.gap.from[passed.axis]);
                    }}
                  >
                    Прочитать пропущенный участок
                  </button>
                ) : linkedNow ? (
                  positionState === 'gap' ? (
                    'Участок без пары'
                  ) : positionState === 'outside' ? (
                    'За границей общего текста'
                  ) : (
                    'Положение приблизительное'
                  )
                ) : (
                  ''
                )}
              </span>
            </>
          ) : null}
          {staff &&
            buildable &&
            (dirty || wire?.status === 'needs_review') &&
            !picking &&
            !review &&
            !conflict && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pending.length > 0 || saving}
                onClick={() => setReview(true)}
              >
                Сохранить для всех
              </button>
            )}
          {a && b && (
            <>
              <button
                className="btn btn-secondary btn-sm parallel-swap-wide"
                type="button"
                disabled={Boolean(picking)}
                onClick={swap}
              >
                Поменять местами
              </button>
              <details className="parallel-more">
                <summary aria-label="Действия с публикациями">Ещё</summary>
                <button
                  className="btn btn-secondary btn-sm"
                  type="button"
                  disabled={Boolean(picking)}
                  onClick={(event) => {
                    const menu = event.currentTarget.closest('details');
                    menu?.removeAttribute('open');
                    menu?.querySelector('summary')?.focus({ preventScroll: true });
                    swap();
                  }}
                >
                  Поменять местами
                </button>
              </details>
            </>
          )}
        </div>
        {(wire?.status === 'suspended' ||
          wire?.status === 'needs_review' ||
          loadError === 'network' ||
          unavailable ||
          resolved?.error ||
          stale.length > 0 ||
          message) && (
          <div className="parallel-map-notices">
            {wire?.status === 'suspended' && (
              <p>Общая карта приостановлена. Доступные полосы можно читать раздельно.</p>
            )}
            {wire?.status === 'needs_review' && (
              <p>Диапазон публикации изменился. Общую карту нужно составить заново.</p>
            )}
            {unavailable && <p role="status">Эта пара публикаций недоступна</p>}
            {loadError === 'network' && (
              <p>
                Не удалось загрузить общую карту.{' '}
                <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>
                  Повторить запрос карты
                </button>
              </p>
            )}
            {resolved?.error && <p>Не удалось сверить адреса соответствий.</p>}
            {stale.length > 0 && (
              <details>
                <summary>
                  Требуют сверки: {pending.length} из {stale.length}
                </summary>
                {staff && (
                  <ul>
                    {stale.map((entry) => (
                      <li key={entry.id}>
                        {entry.label}{' '}
                        {reviewed.includes(entry.id) ? (
                          'Будет удалено'
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setReviewed((list) => [...list, entry.id])}
                          >
                            Удалить при сохранении
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            )}
            {message && <p role="status">{message}</p>}
            {conflict && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={saving}
                onClick={() => void compareLatest()}
              >
                Загрузить новую версию для сверки
              </button>
            )}
          </div>
        )}
        {earlierDraft.length > 0 && (
          <details className="parallel-editor">
            <summary>Черновик для прежнего диапазона</summary>
            <ul>
              {earlierDraft.map((parts, i) => (
                <li key={i}>{parts.join(' → ')}</li>
              ))}
            </ul>
          </details>
        )}
        {review && buildable && staff && !conflict && (
          <div className="parallel-editor">
            <EntryReview
              current={published}
              draft={map}
              excerpt={excerpt}
              order={order}
              stale={stale.filter((entry) => reviewed.includes(entry.id))}
              needsReview={wire?.status === 'needs_review'}
            />
            <div className="parallel-editor-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={saving || pending.length > 0}
                onClick={() => void save()}
              >
                Опубликовать карту
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={saving}
                onClick={() => setReview(false)}
              >
                Отмена
              </button>
            </div>
          </div>
        )}
        {alignment?.nodes.length && !review ? (
          <AlignmentEditor
            map={map}
            draft={picking}
            error={error}
            labels={labels}
            order={order}
            suggestions={suggestions}
            excerpt={excerpt}
            onBegin={begin}
            onPick={pick}
            onStep={step}
            onGo={go}
            onCommit={commit}
            onCancel={cancel}
            onBack={() => {
              if (picking) setPicking({ ...picking, picks: picking.picks.slice(0, -1) });
              setError('');
              setKeyboardPick(undefined);
            }}
            onSuggest={(knot) => {
              begin(
                'point',
                undefined,
                order.map((axis) => knot[axis]),
              );
              go(knot);
            }}
            onRemove={remove}
            onPropose={
              !pending.length && !conflict && (!lostStart || map.start) && (!lostEnd || map.end)
                ? propose
                : undefined
            }
            onUndo={
              history.length ? () => setHistory((previous) => previous.slice(0, -1)) : undefined
            }
            onReset={dirty ? reset : undefined}
          />
        ) : null}
      </div>
      {!valid || (card && card !== 'failed' && (!a || !b) && !unavailable) ? (
        <p role="alert">Эта пара публикаций недоступна</p>
      ) : card === 'failed' ? (
        <div>
          <p role="alert">Не удалось загрузить карточку</p>
          <button
            className="btn btn-secondary"
            type="button"
            onClick={() => {
              setCard(undefined);
              setAttempt((n) => n + 1);
            }}
          >
            Повторить запрос
          </button>
        </div>
      ) : !card || (!load && !unavailable) ? (
        <p role="status">Загружаем карточку…</p>
      ) : (
        <div className="parallel-grid">
          {[a, b].map((member, slot) =>
            member ? (
              <ChapterPane
                key={`${member.publication.id}/${textEpoch}`}
                member={member}
                onReady={ready}
                onGesture={(chapter) => {
                  if (keyboardPick?.axis === (chapter === aID ? 'a' : 'b'))
                    setKeyboardPick(undefined);
                }}
              />
            ) : (
              <p key={slot} className="parallel-pane-message">
                Публикация недоступна.
              </p>
            ),
          )}
        </div>
      )}
    </section>
  );
}

export function ParallelReading() {
  const { id } = useParams();
  const user = useAuth((state) => state.user);
  const [params] = useSearchParams();
  const composition = idOf(id);
  const left = idOf(params.get('left'));
  const right = idOf(params.get('right'));
  const pair = [left, right].sort((a, b) => a - b).join('/');
  return (
    <ParallelPair
      key={`${composition}/${pair}/${user?.id ?? 0}/${user?.role ?? ''}`}
      id={composition}
      left={left}
      right={right}
      staff={canEdit(user)}
    />
  );
}
