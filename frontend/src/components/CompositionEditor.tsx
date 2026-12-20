import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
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

function snapshotDescription(value: CompositionSnapshot, t: TFunction) {
  return t('editor.snapshot', {
    title: value.title,
    first: value.start_page,
    last: value.end_page,
  });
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
  const { t } = useTranslation('compositions');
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
        {' · '}
        {t('editor.pageSpan', { first: current.start_page, last: current.end_page })}
      </p>
      {row.stale && (
        <>
          <p>
            {t('editor.checked', {
              snapshot: snapshotDescription(input.checked, t),
              work: row.checkedWork,
            })}
          </p>
          <p>
            {t('editor.current', {
              snapshot: snapshotDescription(current, t),
              work: publication.work_id,
            })}
          </p>
        </>
      )}
      {row.locked && <p>{t('editor.ineligibleHint')}</p>}
      <div className="catalog-controls">
        {versions ? (
          <label>
            {t('editor.publicationVersion')}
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
              <option value="">{t('editor.chooseVersion')}</option>
              {versions.map((v) => (
                <option value={v.key} key={v.key}>
                  {versionName(v, versions, t)}
                </option>
              ))}
              <option value="new">{t('editor.newVersion')}</option>
            </select>
          </label>
        ) : (
          <>
            <label>
              {t('editor.language')}
              <input
                value={input.language}
                placeholder="ru"
                disabled={row.locked}
                onChange={(event) => update({ language: event.target.value })}
              />
            </label>
            <label>
              {t('editor.kind')}
              <select
                aria-label={t('editor.kind')}
                value={input.kind}
                disabled={row.locked}
                onChange={(event) =>
                  update({ kind: event.target.value as CompositionDescription['kind'] })
                }
              >
                <option value="unknown">{t('editor.unspecified')}</option>
                <option value="original_language">{t('version.originalLanguageText')}</option>
                <option value="translation">{t('version.translation')}</option>
              </select>
            </label>
          </>
        )}
        <label>
          {t('editor.extent')}
          <select
            aria-label={t('editor.extent')}
            value={input.extent}
            disabled={row.locked}
            onChange={(event) =>
              update({ extent: event.target.value as CompositionDescription['extent'] })
            }
          >
            <option value="unknown">{t('editor.noExtent')}</option>
            <option value="full">{t('version.fullText')}</option>
            <option value="abridged">{t('version.abridged')}</option>
          </select>
        </label>
        <label>
          {t('editor.printedTranslator')}
          <input
            value={input.translator}
            maxLength={300}
            disabled={row.locked}
            onChange={(event) => update({ translator: event.target.value })}
          />
        </label>
      </div>
      <label className="composition-evidence">
        {t('editor.verificationBasis')}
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
            {t('editor.recheck')}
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
            {t('editor.confirmMatch')}
          </label>
        )}
        <button type="button" className="btn btn-secondary btn-sm" onClick={remove}>
          {t('editor.unlink')}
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
  const { t } = useTranslation('compositions');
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
  const [similarFailure, setSimilarFailure] = useState<{ key: string; cause?: unknown } | null>(
    null,
  );
  const similarError = similarFailure
    ? apiErrorMessage(similarFailure.cause, t(similarFailure.key))
    : '';
  const [address, setAddress] = useState(initialAddress);
  const [lookupFailure, setLookupFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const lookupError = lookupFailure
    ? apiErrorMessage(lookupFailure.cause, t(lookupFailure.key))
    : '';
  const [linked, setLinked] = useState<RelatedComposition[]>([]);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveFailure, setSaveFailure] = useState<{ key: string; cause?: unknown } | null>(null);
  const error = saveFailure ? apiErrorMessage(saveFailure.cause, t(saveFailure.key)) : '';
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
    setSimilarFailure(null);
    try {
      const { data } = await compositionsApi.search(
        { title: title.trim(), author: similarAuthor.trim(), offset: 0 },
        controller.signal,
      );
      if (!controller.signal.aborted)
        setSimilar({ title, author: similarAuthor, cards: data.compositions });
    } catch (err) {
      if (!controller.signal.aborted)
        setSimilarFailure({ key: 'editor.similarFailed', cause: err });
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
    setLookupFailure(null);
    setLinked([]);
    const parsed = parseChapterAddress(address, window.location.origin);
    if (!parsed) {
      setLookupFailure({ key: 'editor.enterAddress' });
      return;
    }
    const { workId, chapterId } = parsed;
    if (source?.chapter.id === chapterId || rows.some((row) => row.publication.id === chapterId)) {
      setLookupFailure({ key: 'editor.duplicate' });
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
        setLookupFailure({ key: 'create.ineligible' });
        return;
      }
      setRows((current) => [...current, sourceDraft({ work, chapter })]);
      setAddress('');
    } catch (err: unknown) {
      if (!signal.aborted) setLookupFailure({ key: 'editor.checkPublicationFailed', cause: err });
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  };

  const refreshSources = async () => {
    setLookupFailure(null);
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
      setSaveFailure(null);
    } catch (err: unknown) {
      if (!signal.aborted) setLookupFailure({ key: 'editor.reloadSourcesFailed', cause: err });
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  };

  const persist = async (operation: 'save' | 'remove') => {
    setConfirmation(undefined);
    setBusy(true);
    setSaveFailure(null);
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
      setSaveFailure(
        changed ? { key: 'editor.conflict' } : { key: 'editor.saveFailed', cause: err },
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="composition-editor"
      aria-label={t('editor.label')}
      onSubmit={(event) => {
        event.preventDefault();
        if (!allowed || busy || confirmation) return;
        if (card && (removed.length > 0 || publishLinked)) setConfirmation('save');
        else void persist('save');
      }}
    >
      <fieldset className="composition-form" disabled={busy || !!confirmation}>
        <legend>
          {card ? t('card.edit') : bibliographyMode ? t('editor.heading') : t('editor.link')}
        </legend>
        <div className="catalog-controls">
          <label>
            {t('editor.title')}
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={500}
              required
            />
          </label>
          <label>
            {t('editor.date')}
            <input
              value={date}
              onChange={(e) => setDate(e.target.value)}
              maxLength={10}
              placeholder={t('editor.isoDate')}
            />
          </label>
        </div>
        <fieldset className="composition-fields">
          <legend>{t('editor.authors')}</legend>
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
              {t('editor.findSimilar')}
            </button>
            {similarError && <p role="alert">{similarError}</p>}
            {similar?.title === title &&
              similar.author === similarAuthor &&
              (similar.cards.length ? (
                <ul aria-label={t('editor.similar')}>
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
                <p>{t('editor.noSimilar')}</p>
              ))}
          </>
        )}
        {bibliographyMode && (
          <>
            <BibliographyFields value={bibliography} change={setBibliography} />
            <fieldset className="composition-fields">
              <legend>{t('editor.versions')}</legend>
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
                {t('editor.addVersion')}
              </button>
            </fieldset>
            {brokenSource && <p role="alert">{t('editor.reviewSource')}</p>}
          </>
        )}
        <div className="catalog-controls">
          <label>
            {t('editor.chapterAddress')}
            <input
              value={address}
              onChange={(event) => {
                request.current?.abort();
                setChecking(false);
                setLinked([]);
                setLookupFailure(null);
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
            {t('editor.checkPublication')}
          </button>
        </div>
        {checking && <p role="status">{t('editor.checkingAddress')}</p>}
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
                {item.address && <> {t('editor.addHere')}</>}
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
              setLookupFailure(null);
            }}
          />
        ))}
        <div className="catalog-controls">
          <button type="submit" className="btn btn-primary" disabled={!allowed}>
            {t('editor.save')}
          </button>
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            {t('cancel')}
          </button>
          {bibliographyMode && card && (
            <Link
              className="btn btn-secondary"
              target="_blank"
              rel="noopener noreferrer"
              to={`${compositionPath(card.id)}?preview=1${bibliography.state === 'draft' ? '' : `&preview_state=${bibliography.state}`}`}
            >
              {t('editor.preview')}
            </Link>
          )}
          {card && (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={conflict}
              onClick={() => setConfirmation('remove')}
            >
              {t('editor.delete')}
            </button>
          )}
        </div>
      </fieldset>
      {confirmation && (
        <div className="composition-fields">
          {confirmation === 'remove' ? (
            <p>{t('editor.deleteHint')}</p>
          ) : (
            <>
              {publishLinked && <p>{t('editor.publishHint')}</p>}
              {removed.length > 0 && (
                <>
                  <ul>
                    {added.map(({ publication }) => (
                      <li key={publication.id}>
                        {t('editor.addNamed', { title: publication.title })}
                      </li>
                    ))}
                    {removed.map(({ publication }) => (
                      <li key={publication.id}>
                        {t('editor.unlinkNamed', { title: publication.title })}
                      </li>
                    ))}
                  </ul>
                  <p>{t('editor.pairHint')}</p>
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
                ? t('editor.confirmDelete')
                : publishLinked
                  ? t('editor.confirmPublish')
                  : t('editor.confirmChanges')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setConfirmation(undefined)}
            >
              {t('editor.continue')}
            </button>
          </div>
        </div>
      )}
      {busy && <p role="status">{t('editor.saving')}</p>}
      {error && <p role="alert">{error}</p>}
      {conflict &&
        (card && onReload ? (
          <button type="button" className="btn btn-secondary" onClick={onReload}>
            {t('editor.reloadRecord')}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={checking}
            onClick={() => void refreshSources()}
          >
            {t('editor.recheckPublications')}
          </button>
        ))}
    </form>
  );
}
