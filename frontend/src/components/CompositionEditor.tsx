import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { chaptersApi, worksApi } from '../services/api';
import type { Publication } from '../services/catalog';
import {
  compositionPath,
  compositionsApi,
  type Composition,
  type CompositionAuthor,
  type CompositionDescription,
  type CompositionMember,
  type CompositionMemberInput,
  type CompositionSnapshot,
} from '../services/compositions';
import type { Chapter, Work } from '../types';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { canLinkPublication, parseChapterAddress } from '../utils/chapterAddress';
import { chapterPath } from '../utils/paths';
import { PersonPicker } from './PersonPicker';
import './PublicationCatalog.css';

interface Source {
  work: Work;
  chapter: Chapter;
}

async function loadSource(workId: number, chapterId: number, signal: AbortSignal) {
  const [{ data: work }, { data: chapter }, { data: card }] = await Promise.all([
    worksApi.get(workId, signal),
    chaptersApi.get(workId, chapterId, signal),
    compositionsApi.byChapter(workId, chapterId, signal),
  ]);
  if (work.id !== workId || chapter.id !== chapterId || chapter.work_id !== workId) {
    throw new Error('Глава по этому адресу не найдена');
  }
  return { work, chapter, card };
}

interface DraftPublication {
  publication: Publication;
  current: CompositionSnapshot;
  checkedWork: number;
  input: CompositionMemberInput;
  pending: boolean;
  ready: boolean;
  locked: boolean;
  stale: boolean;
}

function sourceDraft({ work, chapter }: Source): DraftPublication {
  const { title, start_page, end_page } = chapter;
  const checked = { title, start_page, end_page };
  return {
    publication: {
      id: chapter.id,
      work_id: work.id,
      title,
      work_title: work.title,
      authors: [],
      path: chapterPath(work, chapter),
    },
    current: checked,
    checkedWork: work.id,
    input: {
      work_id: work.id,
      chapter_id: chapter.id,
      checked,
      confirm: false,
      language: work.language === 'und' ? '' : (work.language ?? ''),
      kind: 'unknown',
      extent: 'unknown',
      translator: '',
      evidence: '',
    },
    pending: true,
    ready: true,
    locked: false,
    stale: false,
  };
}

function memberDraft(member: CompositionMember): DraftPublication {
  const { publication, language, kind, extent, translator } = member;
  const current = {
    title: publication.title,
    start_page: member.start_page ?? 0,
    end_page: member.end_page ?? 0,
  };
  return {
    publication,
    current,
    checkedWork: member.checked_work_id ?? publication.work_id,
    input: {
      work_id: publication.work_id,
      chapter_id: publication.id,
      checked: member.checked ?? current,
      evidence: member.evidence ?? '',
      confirm: false,
      language,
      kind,
      extent,
      translator,
    },
    pending: false,
    ready: false,
    locked: !!(member.closed || member.ineligible),
    stale: !!member.stale,
  };
}

function snapshotDescription(value: CompositionSnapshot) {
  return `${value.title} · полосы ${value.start_page}–${value.end_page}`;
}

function PublicationFields({
  row,
  change,
  remove,
}: {
  row: DraftPublication;
  change: (row: DraftPublication) => void;
  remove: () => void;
}) {
  const { publication, current, input } = row;
  const update = (patch: Partial<CompositionDescription> & { evidence?: string }) =>
    change({ ...row, pending: true, input: { ...input, ...patch, confirm: false } });
  return (
    <fieldset className="composition-fields">
      <legend>{publication.title}</legend>
      <p>
        <Link to={publication.path} target="_blank" rel="noopener noreferrer">
          {publication.work_title}
        </Link>
        {' · '}Полосы {current.start_page}–{current.end_page}
      </p>
      {row.stale && (
        <>
          <p>
            Подтверждённая версия — {snapshotDescription(input.checked)} (том № {row.checkedWork})
          </p>
          <p>
            Текущая версия — {snapshotDescription(current)} (том № {publication.work_id})
          </p>
        </>
      )}
      {row.locked && <p>Эту публикацию можно оставить в карточке или отвязать.</p>}
      <div className="catalog-controls">
        <label>
          Язык
          <input
            value={input.language}
            placeholder="ru"
            disabled={row.locked}
            onChange={(event) => update({ language: event.target.value })}
          />
        </label>
        <label>
          Вид
          <select
            aria-label="Вид"
            value={input.kind}
            disabled={row.locked}
            onChange={(event) =>
              update({ kind: event.target.value as CompositionDescription['kind'] })
            }
          >
            <option value="unknown">Не указан</option>
            <option value="original_language">Текст на языке оригинала</option>
            <option value="translation">Перевод</option>
          </select>
        </label>
        <label>
          Полнота
          <select
            aria-label="Полнота"
            value={input.extent}
            disabled={row.locked}
            onChange={(event) =>
              update({ extent: event.target.value as CompositionDescription['extent'] })
            }
          >
            <option value="unknown">Не указана</option>
            <option value="full">Полный текст</option>
            <option value="abridged">Сокращённый текст</option>
          </select>
        </label>
        <label>
          Переводчик
          <input
            value={input.translator}
            maxLength={300}
            disabled={row.locked}
            onChange={(event) => update({ translator: event.target.value })}
          />
        </label>
      </div>
      <label className="composition-evidence">
        Основание сверки
        <textarea
          value={input.evidence}
          maxLength={1000}
          rows={2}
          disabled={row.locked}
          onChange={(event) => update({ evidence: event.target.value })}
        />
      </label>
      <div className="catalog-controls">
        {!row.locked && !row.ready && (
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => change({ ...row, ready: true, pending: true })}
          >
            Сверить заново
          </button>
        )}
        {!row.locked && row.ready && (
          <label className="composition-confirm">
            <input
              type="checkbox"
              checked={input.confirm}
              disabled={!input.evidence.trim() || !input.language.trim()}
              onChange={(event) =>
                change({
                  ...row,
                  input: { ...input, confirm: event.target.checked },
                })
              }
            />
            Подтверждаю сверку
          </label>
        )}
        <button type="button" className="btn btn-secondary btn-sm" onClick={remove}>
          Отвязать публикацию
        </button>
      </div>
    </fieldset>
  );
}

interface EditorProps {
  card?: Composition;
  source?: Source;
  initialAddress?: string;
  returnTo?: string;
  onCancel: () => void;
  onSaved: (id: number) => void;
  onReload?: () => void;
  onRemoved?: () => void;
}

interface RelatedComposition {
  card: Composition;
  address?: string;
}

export function CompositionEditor({
  card,
  source,
  initialAddress = '',
  returnTo,
  onCancel,
  onSaved,
  onReload,
  onRemoved,
}: EditorProps) {
  const [title, setTitle] = useState(card?.title ?? '');
  const [date, setDate] = useState(card?.date_text ?? '');
  const [authors, setAuthors] = useState<CompositionAuthor[]>(card?.authors ?? []);
  const [rows, setRows] = useState<DraftPublication[]>(() =>
    card ? card.publications.map(memberDraft) : source ? [sourceDraft(source)] : [],
  );
  const [address, setAddress] = useState(initialAddress);
  const [lookupError, setLookupError] = useState('');
  const [linked, setLinked] = useState<RelatedComposition[]>([]);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [confirmation, setConfirmation] = useState<'save' | 'remove'>();
  const request = useRef<AbortController | null>(null);
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      request.current?.abort();
    };
  }, []);

  const original = card?.publications ?? [];
  const removed = original.filter(
    ({ publication }) => !rows.some((row) => row.publication.id === publication.id),
  );
  const added = rows.filter(
    ({ publication }) => !original.some((row) => row.publication.id === publication.id),
  );
  const allowed =
    !!title.trim() &&
    rows.length >= (card ? 1 : 2) &&
    rows.every((row) => !row.pending || row.input.confirm) &&
    !checking &&
    !conflict &&
    linked.length === 0;

  const startLookup = () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setChecking(true);
    return controller.signal;
  };

  const checkAddress = async () => {
    setLookupError('');
    setLinked([]);
    const parsed = parseChapterAddress(address, window.location.origin);
    if (!parsed) {
      setLookupError('Укажите ссылку на главу или журнальную статью Читальни');
      return;
    }
    const { workId, chapterId } = parsed;
    if (source?.chapter.id === chapterId || rows.some((row) => row.publication.id === chapterId)) {
      setLookupError('Эта публикация уже в списке');
      return;
    }
    const signal = startLookup();
    try {
      const [{ work, chapter, card: targetCard }, sourceCard] = await Promise.all([
        loadSource(workId, chapterId, signal),
        source
          ? compositionsApi
              .byChapter(source.work.id, source.chapter.id, signal)
              .then(({ data }) => data)
          : card,
      ]);
      if (signal.aborted) return;
      const existing = original.find((row) => row.publication.id === chapterId);
      if (existing && targetCard?.id === card?.id) {
        setRows((current) => [...current, memberDraft(existing)]);
        setAddress('');
        return;
      }
      if (targetCard || (!card && sourceCard)) {
        const links: RelatedComposition[] = [];
        if (sourceCard) {
          links.push({
            card: sourceCard,
            address: targetCard ? undefined : chapterPath(work, chapter),
          });
        }
        if (targetCard && targetCard.id !== sourceCard?.id) {
          links.push({
            card: targetCard,
            address: !sourceCard && source ? chapterPath(source.work, source.chapter) : undefined,
          });
        }
        setLinked(links);
        return;
      }
      if (!canLinkPublication(work, chapter)) {
        setLookupError('Эта глава закрыта или не подходит для привязки');
        return;
      }
      setRows((current) => [...current, sourceDraft({ work, chapter })]);
      setAddress('');
    } catch (err: unknown) {
      if (!signal.aborted) setLookupError(apiErrorMessage(err, 'Не удалось проверить публикацию'));
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  };

  const refreshSources = async () => {
    setLookupError('');
    const signal = startLookup();
    try {
      const sources = await Promise.all(
        rows.map(({ input }) => loadSource(input.work_id, input.chapter_id, signal)),
      );
      if (signal.aborted) return;
      const free = sources.filter(({ card }) => !card);
      const cards = new Map<number, RelatedComposition>();
      for (const { card } of sources) {
        if (card) cards.set(card.id, { card });
      }
      if (cards.size > 0) {
        const links = [...cards.values()];
        if (links.length === 1 && free.length === 1) {
          links[0].address = chapterPath(free[0].work, free[0].chapter);
        }
        setLinked(links);
        return;
      }

      const refreshed = sources.map(({ work, chapter }, i) => {
        const row = rows[i];
        const fresh = sourceDraft({ work, chapter });
        const { checked } = row.input;
        return {
          ...fresh,
          input: { ...row.input, confirm: false },
          stale:
            checked.title !== fresh.current.title ||
            checked.start_page !== fresh.current.start_page ||
            checked.end_page !== fresh.current.end_page,
          locked: !canLinkPublication(work, chapter),
        };
      });
      setRows(refreshed);
      setLinked([]);
      setConflict(false);
      setError('');
    } catch (err: unknown) {
      if (!signal.aborted) setLookupError(apiErrorMessage(err, 'Не удалось перечитать источники'));
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  };

  const persist = async (operation: 'save' | 'remove') => {
    setConfirmation(undefined);
    setBusy(true);
    setError('');
    try {
      if (operation === 'remove' && card?.revision !== undefined) {
        await compositionsApi.remove(card.id, card.revision);
        if (active.current) onRemoved?.();
      } else {
        const input = {
          title,
          date_text: date,
          author_ids: authors.map((author) => author.id),
          revision: card?.revision,
          publications: rows.map((row) => ({
            ...row.input,
            checked: row.input.confirm ? row.current : row.input.checked,
          })),
        };
        const { data } = await (card
          ? compositionsApi.update(card.id, input)
          : compositionsApi.create(input));
        if (active.current) onSaved(data.id);
      }
    } catch (err: unknown) {
      const changed = apiErrorStatus(err) === 409;
      setConflict(changed);
      setError(
        changed
          ? 'Карточка или публикация изменилась. Проверьте данные перед сохранением'
          : apiErrorMessage(err, 'Не удалось сохранить карточку'),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="composition-editor"
      aria-label="Редактор произведения"
      onSubmit={(event) => {
        event.preventDefault();
        if (!allowed || busy || confirmation) return;
        if (card && removed.length > 0) setConfirmation('save');
        else void persist('save');
      }}
    >
      <fieldset className="composition-form" disabled={busy || !!confirmation}>
        <legend>{card ? 'Изменить карточку' : 'Связать публикации'}</legend>
        <div className="catalog-controls">
          <label>
            Общее заглавие
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={500}
              required
            />
          </label>
          <label>
            Дата произведения
            <input
              value={date}
              onChange={(e) => setDate(e.target.value)}
              maxLength={10}
              placeholder="ГГГГ-ММ-ДД"
            />
          </label>
        </div>
        <fieldset className="composition-fields">
          <legend>Авторы</legend>
          {authors.map((author, i) => (
            <PersonPicker
              key={author.id}
              index={i + 1}
              personId={author.id}
              personName={author.name}
              personSlug=""
              onChange={() => setAuthors((prev) => prev.filter(({ id }) => id !== author.id))}
            />
          ))}
          <PersonPicker
            key={authors.map((author) => author.id).join('/')}
            index={authors.length + 1}
            personId={null}
            personName=""
            personSlug=""
            onChange={(author) => {
              if (author && !authors.some(({ id }) => id === author.id))
                setAuthors([...authors, author]);
            }}
          />
        </fieldset>
        <div className="catalog-controls">
          <label>
            Адрес главы
            <input
              value={address}
              onChange={(event) => {
                request.current?.abort();
                setChecking(false);
                setLinked([]);
                setLookupError('');
                setAddress(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (!checking && address.trim()) void checkAddress();
                }
              }}
            />
          </label>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!address.trim() || checking}
            onClick={() => void checkAddress()}
          >
            Проверить публикацию
          </button>
        </div>
        {checking && <p role="status">Проверяем адрес главы…</p>}
        {lookupError && <p role="alert">{lookupError}</p>}
        {linked.length > 0 && (
          <ul className="search-catalog-list">
            {linked.map((item) => (
              <li key={item.card.id}>
                <Link
                  to={compositionPath(item.card.id)}
                  state={{
                    edit: !!item.address,
                    initialAddress: item.address,
                    returnTo,
                  }}
                >
                  {item.card.title}
                </Link>
                {item.address && <> · Добавить публикацию к этой карточке</>}
              </li>
            ))}
          </ul>
        )}
        {rows.map((row) => (
          <PublicationFields
            key={row.publication.id}
            row={row}
            change={(changed) =>
              setRows((all) =>
                all.map((r) => (r.publication.id === row.publication.id ? changed : r)),
              )
            }
            remove={() => {
              setRows((all) => all.filter((r) => r.publication.id !== row.publication.id));
              setLookupError('');
            }}
          />
        ))}
        <div className="catalog-controls">
          <button type="submit" className="btn btn-primary" disabled={!allowed}>
            Сохранить карточку
          </button>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Отмена
          </button>
          {card && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={conflict}
              onClick={() => setConfirmation('remove')}
            >
              Удалить карточку
            </button>
          )}
        </div>
      </fieldset>
      {confirmation && (
        <div className="composition-fields">
          {confirmation === 'remove' ? (
            <p>Главы сохранятся. Прежние пары и переводы останутся доступны.</p>
          ) : (
            <>
              <ul>
                {added.map(({ publication }) => (
                  <li key={publication.id}>Добавить «{publication.title}»</li>
                ))}
                {removed.map(({ publication }) => (
                  <li key={publication.id}>Отвязать «{publication.title}»</li>
                ))}
              </ul>
              <p>Прежняя пара изданий может снова появиться у главы.</p>
            </>
          )}
          <div className="catalog-controls">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void persist(confirmation)}
            >
              {confirmation === 'remove'
                ? 'Подтвердить удаление карточки'
                : 'Подтвердить изменение состава'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setConfirmation(undefined)}
            >
              Продолжить редактирование
            </button>
          </div>
        </div>
      )}
      {busy && <p role="status">Сохраняем изменения…</p>}
      {error && <p role="alert">{error}</p>}
      {conflict &&
        (card && onReload ? (
          <button type="button" className="btn btn-secondary" onClick={onReload}>
            Перечитать карточку
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={checking}
            onClick={() => void refreshSources()}
          >
            Проверить публикации заново
          </button>
        ))}
    </form>
  );
}
