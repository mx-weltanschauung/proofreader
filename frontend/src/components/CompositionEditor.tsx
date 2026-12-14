import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Publication } from '../services/catalog';
import {
  compositionPath,
  compositionsApi,
  loadCompositionSource,
  emptyBibliography,
  versionName,
  versionKey,
  type CompositionSummary,
  type VersionInput,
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
import { BibliographyFields, CompositionVersionEditor } from './CompositionVersionEditor';
import './PublicationCatalog.css';

interface Source {
  work: Work;
  chapter: Chapter;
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
      version_key: member.version_id ? versionKey(member.version_id) : undefined,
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
  versions,
  addVersion,
  change,
  remove,
}: {
  row: DraftPublication;
  versions?: VersionInput[];
  addVersion: () => void;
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
        {versions ? (
          <label>
            Версия публикации
            <select
              value={input.version_key ?? ''}
              disabled={row.locked}
              onChange={(event) => {
                if (event.target.value === 'new') addVersion();
                else
                  change({
                    ...row,
                    pending: true,
                    ready: true,
                    input: { ...input, version_key: event.target.value, confirm: false },
                  });
              }}
            >
              <option value="">Выберите версию</option>
              {versions.map((v) => (
                <option value={v.key} key={v.key}>
                  {versionName(v, versions)}
                </option>
              ))}
              <option value="new">Новая версия</option>
            </select>
          </label>
        ) : (
          <>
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
          </>
        )}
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
          Подпись переводчика в издании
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
              disabled={
                !input.evidence.trim() ||
                !(versions
                  ? versions.find((v) => v.key === input.version_key)?.language.trim()
                  : input.language.trim())
              }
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

function newVersion(key: string, row?: DraftPublication): VersionInput {
  return {
    key,
    title: '',
    language: row?.input.language ?? '',
    kind: row?.input.kind ?? 'unknown',
    edition_label: '',
    in_house: false,
    contributors: [],
    sources: [],
  };
}

interface EditorProps {
  card?: Composition;
  bibliographyMode?: boolean;
  initialAuthor?: CompositionAuthor;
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
  bibliographyMode = !!card?.bibliography,
  initialAuthor,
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
  const [authors, setAuthors] = useState<CompositionAuthor[]>(
    card?.authors ?? (initialAuthor ? [initialAuthor] : []),
  );
  const [bibliography, setBibliography] = useState(card?.bibliography ?? emptyBibliography);
  const nextVersion = useRef(0);
  const [versions, setVersions] = useState<VersionInput[]>(
    () =>
      card?.versions?.map((v) => ({
        ...v,
        key: versionKey(v.id),
        sources: v.sources.map(({ version_id, ...s }) => ({
          ...s,
          version_key: version_id ? versionKey(version_id) : undefined,
        })),
      })) ?? (source && bibliographyMode ? [newVersion('new-0', sourceDraft(source))] : []),
  );
  const [rows, setRows] = useState<DraftPublication[]>(() => {
    if (card) return card.publications.map(memberDraft);
    if (!source) return [];
    const row = sourceDraft(source);
    if (bibliographyMode) row.input.version_key = 'new-0';
    return [row];
  });
  const [similar, setSimilar] = useState<{
    title: string;
    author: string;
    cards: CompositionSummary[];
  }>();
  const [similarError, setSimilarError] = useState('');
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
  const similarRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      request.current?.abort();
      similarRequest.current?.abort();
    };
  }, []);

  const original = card?.publications ?? [];
  const removed = original.filter(
    ({ publication }) => !rows.some((row) => row.publication.id === publication.id),
  );
  const added = rows.filter(
    ({ publication }) => !original.some((row) => row.publication.id === publication.id),
  );
  const byVersion = new Map(versions.map((v) => [v.key, v]));
  const brokenSource = versions.some((version) =>
    version.sources.some(
      (origin) =>
        origin.chapter_id !== undefined &&
        !rows.some(
          ({ input }) =>
            input.chapter_id === origin.chapter_id && input.version_key === origin.version_key,
        ),
    ),
  );
  const addVersion = (row?: DraftPublication) => {
    const key = `new-${++nextVersion.current}`;
    setVersions((current) => [...current, newVersion(key, row)]);
    if (row)
      setRows((current) =>
        current.map((r) =>
          r.publication.id === row.publication.id
            ? {
                ...r,
                pending: true,
                ready: true,
                input: { ...r.input, version_key: key, confirm: false },
              }
            : r,
        ),
      );
  };
  const similarAuthor = authors[0]?.name ?? '';
  const checkSimilar = async () => {
    similarRequest.current?.abort();
    const controller = new AbortController();
    similarRequest.current = controller;
    setSimilarError('');
    try {
      const { data } = await compositionsApi.search(
        { title: title.trim(), author: similarAuthor.trim(), offset: 0 },
        controller.signal,
      );
      if (!controller.signal.aborted)
        setSimilar({ title, author: similarAuthor, cards: data.compositions });
    } catch (err) {
      if (!controller.signal.aborted)
        setSimilarError(apiErrorMessage(err, 'Не удалось найти похожие карточки'));
    }
  };
  const publishLinked =
    card?.bibliography?.state === 'linked' && bibliography.state === 'published';
  const allowed =
    !!title.trim() &&
    (bibliographyMode
      ? !brokenSource &&
        versions.every((v) => v.language.trim()) &&
        rows.every((row) => row.input.version_key && byVersion.has(row.input.version_key))
      : rows.length >= (card ? 1 : 2)) &&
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
        loadCompositionSource(workId, chapterId, signal),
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
        rows.map(({ input }) => loadCompositionSource(input.work_id, input.chapter_id, signal)),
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
          ...(bibliographyMode ? { bibliography, versions } : {}),
          publications: rows.map((row) => {
            const version = byVersion.get(row.input.version_key ?? '');
            return {
              ...row.input,
              ...(version
                ? {
                    language: version.language,
                    kind:
                      version.kind === 'author_revision'
                        ? ('original_language' as const)
                        : version.kind,
                  }
                : {}),
              checked: row.input.confirm ? row.current : row.input.checked,
            };
          }),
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
        if (card && (removed.length > 0 || publishLinked)) setConfirmation('save');
        else void persist('save');
      }}
    >
      <fieldset className="composition-form" disabled={busy || !!confirmation}>
        <legend>
          {card
            ? 'Изменить карточку'
            : bibliographyMode
              ? 'Карточка произведения'
              : 'Связать публикации'}
        </legend>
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
        {bibliographyMode && !card && (
          <>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={title.trim().length < 2}
              onClick={() => void checkSimilar()}
            >
              Найти похожие карточки
            </button>
            {similarError && <p role="alert">{similarError}</p>}
            {similar?.title === title &&
              similar.author === similarAuthor &&
              (similar.cards.length ? (
                <ul aria-label="Похожие карточки">
                  {similar.cards.map((match) => (
                    <li key={match.id}>
                      <Link
                        to={compositionPath(match.id)}
                        state={
                          source
                            ? {
                                edit: true,
                                initialAddress: chapterPath(source.work, source.chapter),
                                returnTo,
                              }
                            : undefined
                        }
                      >
                        {match.title}
                      </Link>
                      {match.authors.length > 0 && (
                        <> · {match.authors.map((author) => author.name).join(', ')}</>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Похожие карточки не найдены</p>
              ))}
          </>
        )}
        {bibliographyMode && (
          <>
            <BibliographyFields value={bibliography} change={setBibliography} />
            <fieldset className="composition-fields">
              <legend>Версии</legend>
              {versions.map((version) => (
                <CompositionVersionEditor
                  key={version.key}
                  value={version}
                  compositionId={card?.id}
                  versions={versions}
                  publications={rows.map((row) => row.input)}
                  change={(changed) =>
                    setVersions((current) =>
                      current.map((v) => (v.key === version.key ? changed : v)),
                    )
                  }
                  remove={() =>
                    setVersions((current) => current.filter((v) => v.key !== version.key))
                  }
                />
              ))}
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => addVersion()}
              >
                Добавить версию
              </button>
            </fieldset>
            {brokenSource && (
              <p role="alert">
                После переноса или отвязки главы уточните публикацию источника в&nbsp;версии
              </p>
            )}
          </>
        )}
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
            versions={bibliographyMode ? versions : undefined}
            addVersion={() => addVersion(row)}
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
          {bibliographyMode && card && (
            <Link
              className="btn btn-secondary"
              target="_blank"
              rel="noopener noreferrer"
              to={`${compositionPath(card.id)}?preview=1${bibliography.state === 'draft' ? '' : `&preview_state=${bibliography.state}`}`}
            >
              Предпросмотр сохранённой карточки
            </Link>
          )}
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
              {publishLinked && (
                <p>
                  Проверьте общие сведения. Читатели увидят заглавие, имена авторов
                  и&nbsp;библиографию даже при закрытых публикациях.
                </p>
              )}
              {removed.length > 0 && (
                <>
                  <ul>
                    {added.map(({ publication }) => (
                      <li key={publication.id}>Добавить «{publication.title}»</li>
                    ))}
                    {removed.map(({ publication }) => (
                      <li key={publication.id}>Отвязать «{publication.title}»</li>
                    ))}
                  </ul>
                  <p>Прежняя пара изданий может снова появиться у&nbsp;главы.</p>
                </>
              )}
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
                : publishLinked
                  ? 'Подтвердить публикацию карточки'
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
