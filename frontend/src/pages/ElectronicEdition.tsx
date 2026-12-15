import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MarkdownEditor } from '../components/MarkdownEditor';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import {
  compositionPath,
  compositionsApi,
  type Composition,
  type CompositionVersion,
  versionKinds,
} from '../services/compositions';
import {
  type ElectronicDraft,
  type ElectronicDraftInput,
  type ElectronicSection,
  electronicDraftPath,
  electronicEditionsApi,
} from '../services/electronicEditions';
import { apiErrorMessage, apiErrorStatus } from '../utils/apiError';
import { chapterPath } from '../utils/paths';
import './Search.css';
import './ElectronicEdition.css';

const emptySection: ElectronicSection = { title: '', markdown: '' };

function positiveId(raw: string | null | undefined): number {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 && /^\d+$/.test(raw ?? '') ? id : 0;
}

type EditionData = {
  card: Composition;
  version?: CompositionVersion;
  draft?: ElectronicDraft;
};

function savedVersion(card: Composition, id: number) {
  return card.versions?.find((version) => version.id === id);
}

function versionSourceLabel(card: Composition, source: CompositionVersion['sources'][number]) {
  const publication = card.publications.find(
    (item) => item.publication.id === source.chapter_id,
  )?.publication;
  const version = source.version_id ? savedVersion(card, source.version_id) : undefined;
  return (
    [
      publication?.title ?? version?.title ?? (version && versionKinds[version.kind]),
      source.citation,
    ]
      .filter(Boolean)
      .join(' · ') || (source.chapter_missing ? 'Исходная публикация удалена' : 'Исходная версия')
  );
}

function EditionForm({ card: initialCard, version: initialVersion, draft }: EditionData) {
  const navigate = useNavigate();
  const [card, setCard] = useState(initialCard);
  const [saved, setSaved] = useState(draft);
  const [input, setInput] = useState<ElectronicDraftInput>(
    draft ?? {
      composition_revision: initialCard.revision ?? 0,
      version_id: initialVersion?.id ?? 0,
      title: initialVersion?.inherited_metadata ? '' : initialVersion?.title || initialCard.title,
      language: initialVersion?.language ?? '',
      source: '',
      extent: 'full',
      sections: [emptySection],
    },
  );
  const [dirty, setDirty] = useState(!draft);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [fileError, setFileError] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(input.composition_revision !== card.revision);
  const section = input.sections[active];
  const version = savedVersion(card, input.version_id);

  function change(patch: Partial<ElectronicDraftInput>) {
    setInput((value) => ({ ...value, ...patch }));
    setDirty(true);
    setConfirm(false);
  }

  function changeSection(patch: Partial<ElectronicSection>) {
    setFileError('');
    change({
      sections: input.sections.map((value, i) => (i === active ? { ...value, ...patch } : value)),
    });
  }

  function reportFailure(err: unknown, fallback: string) {
    if (apiErrorStatus(err) === 409) {
      setConflict(true);
      setError('Черновик, карточка или выпуск изменились. Введённый текст остался в форме.');
    } else {
      setError(apiErrorMessage(err, fallback));
    }
  }

  async function loadFile(file: File) {
    setBusy(true);
    setConfirm(false);
    setFileError('');
    try {
      if (file.size > 2 << 20) {
        setFileError('Загрузите файл размером до 2 МБ или вставьте текст по разделам.');
        return;
      }
      const markdown = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      changeSection({ markdown });
    } catch {
      setFileError('Сохраните файл в кодировке UTF-8 и загрузите его снова.');
    } finally {
      setBusy(false);
    }
  }

  async function refreshCard() {
    setBusy(true);
    setError('');
    try {
      const { data } = await compositionsApi.get(card.id, new AbortController().signal);
      const currentVersion = savedVersion(data, input.version_id);
      if (!data.revision) return;
      setCard(data);
      change({
        composition_revision: data.revision,
        version_id: currentVersion?.id ?? 0,
        language: currentVersion?.language ?? input.language,
      });
      setConflict(false);
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось сверить карточку'));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError('');
    try {
      const { data } = saved
        ? await electronicEditionsApi.update(saved.id, { ...input, revision: saved.revision })
        : await electronicEditionsApi.create(card.id, input);
      setInput(data);
      setSaved(data);
      setDirty(false);
      if (!saved) void navigate(electronicDraftPath(data.id), { replace: true });
    } catch (err) {
      reportFailure(err, 'Не удалось сохранить черновик');
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!saved || dirty || fileError || conflict) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await electronicEditionsApi.publish(saved.id, {
        revision: saved.revision,
        composition_revision: saved.composition_revision,
      });
      void navigate(chapterPath({ id: data.work_id }, { id: data.chapter_id }), { replace: true });
    } catch (err) {
      reportFailure(err, 'Не удалось выпустить издание. Подтвердите выпуск ещё раз.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Link to={compositionPath(card.id)}>← {card.title}</Link>
      <h1>Электронное издание</h1>
      {version && (
        <p>
          {version.title || versionKinds[version.kind]} · {version.language}
        </p>
      )}
      {card.authors.length > 0 && <p>{card.authors.map((author) => author.name).join(', ')}</p>}
      {!!version?.contributors.length && (
        <ul>
          {version.contributors.map((person, i) => (
            <li key={i}>
              {person.role === 'translator' ? 'Перевод' : 'Редактура'} · {person.printed}
            </li>
          ))}
        </ul>
      )}
      {!!version?.sources.length && (
        <section>
          <h2>Источники версии</h2>
          <ul>
            {version.sources.map((source, i) => (
              <li key={i}>{versionSourceLabel(card, source)}</li>
            ))}
          </ul>
        </section>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (version && !busy && !conflict && !fileError) void save();
        }}
      >
        <fieldset className="electronic-form-fields" disabled={busy}>
          {(!version || draft?.version_id === 0) && (
            <label>
              Версия произведения
              <select
                required
                value={input.version_id || ''}
                onChange={(event) => {
                  const selected = savedVersion(card, positiveId(event.target.value));
                  change({
                    version_id: selected?.id ?? 0,
                    language: selected?.language ?? input.language,
                    composition_revision: card.revision ?? input.composition_revision,
                  });
                  setConflict(false);
                  setError('');
                }}
              >
                <option value="">Выберите версию</option>
                {card.versions?.map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.title || versionKinds[item.kind]} · {item.language}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="catalog-controls">
            <label>
              Заглавие издания
              <input
                required
                maxLength={500}
                value={input.title}
                onChange={(event) => change({ title: event.target.value })}
              />
            </label>
            <label>
              Полнота текста
              <select
                value={input.extent}
                onChange={(event) =>
                  change({ extent: event.target.value as ElectronicDraftInput['extent'] })
                }
              >
                <option value="full">Полный текст</option>
                <option value="abridged">Сокращённый текст</option>
                <option value="unknown">Неизвестна</option>
              </select>
            </label>
          </div>
          <label>
            Источник текста
            <textarea
              required
              maxLength={1000}
              rows={2}
              value={input.source}
              onChange={(event) => change({ source: event.target.value })}
            />
          </label>
          <h2>Разделы</h2>
          <div className="catalog-controls">
            <label>
              Выбранный раздел
              <select value={active} onChange={(event) => setActive(Number(event.target.value))}>
                {input.sections.map((value, i) => (
                  <option value={i} key={i}>
                    {value.title || `Раздел ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={input.sections.length >= 200}
              onClick={() => {
                setActive(input.sections.length);
                change({ sections: [...input.sections, emptySection] });
              }}
            >
              Добавить раздел
            </button>
            {input.sections.length > 1 && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setActive(Math.max(0, active - 1));
                  change({ sections: input.sections.filter((_, i) => i !== active) });
                }}
              >
                Убрать раздел
              </button>
            )}
          </div>
          <label>
            Заглавие раздела
            <input
              maxLength={500}
              required={input.sections.length > 1}
              value={section.title}
              onChange={(event) => changeSection({ title: event.target.value })}
            />
          </label>
          <label>
            Загрузить Markdown
            <input
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void loadFile(file);
              }}
            />
          </label>
          <MarkdownEditor
            key={active}
            initialContent={section.markdown}
            onChange={(markdown) => changeSection({ markdown })}
            textareaLabel="Markdown раздела"
            sanitizeUntrustedContent
          />
        </fieldset>
        {(fileError || error) && <p role="alert">{fileError || error}</p>}
        {conflict && (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={() => void refreshCard()}
          >
            Сверить карточку
          </button>
        )}
        <button
          type="submit"
          className="btn btn-secondary"
          disabled={!version || busy || conflict || !!fileError}
        >
          Сохранить черновик
        </button>
      </form>

      {saved && (
        <>
          <h2 id="electronic-preview">Предпросмотр издания</h2>
          {dirty && <p>Сохраните правки, чтобы обновить предпросмотр.</p>}
          <section aria-labelledby="electronic-preview" className="electronic-preview">
            {saved.warnings.length > 0 && (
              <ul>
                {saved.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            )}
            <div className="electronic-preview-source">
              <strong>Источник текста</strong>
              <p>{saved.source}</p>
            </div>
            {saved.preview.map((part, i) => (
              <div
                key={i}
                className="electronic-preview-section"
                dangerouslySetInnerHTML={{ __html: part.html }}
              />
            ))}
          </section>
          {confirm ? (
            <section aria-label="Подтверждение выпуска">
              <p>
                Издание получит открытый адрес, даже если библиографическая карточка остаётся в
                черновике.
              </p>
              <div className="catalog-controls">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || conflict}
                  onClick={() => void publish()}
                >
                  Выпустить издание
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy}
                  onClick={() => setConfirm(false)}
                >
                  Отмена
                </button>
              </div>
            </section>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || dirty || conflict || !!fileError}
              onClick={() => setConfirm(true)}
            >
              Перейти к выпуску
            </button>
          )}
        </>
      )}
    </>
  );
}

function EditionLoader({
  draftId,
  compositionId,
  versionId,
}: {
  draftId: number;
  compositionId: number;
  versionId: number;
}) {
  const [loaded, setLoaded] = useState<EditionData>();
  const [recovered, setRecovered] = useState<ElectronicDraft>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const draft = draftId
        ? (await electronicEditionsApi.get(draftId, controller.signal)).data
        : undefined;
      if (draft?.published) {
        if (!controller.signal.aborted) setRecovered(draft);
        return;
      }
      try {
        const { data: card } = await compositionsApi.get(
          draft?.composition_id ?? compositionId,
          controller.signal,
        );
        const version = savedVersion(card, draft?.version_id ?? versionId);
        if (!card.revision || (!draft && !version))
          throw new Error('Сохранённая версия не найдена');
        if (!controller.signal.aborted) setLoaded({ card, version, draft });
      } catch (err) {
        if (!draft || apiErrorStatus(err) !== 404) throw err;
        if (!controller.signal.aborted) setRecovered(draft);
      }
    };
    void load().catch((err: unknown) => {
      if (!controller.signal.aborted)
        setError(apiErrorMessage(err, 'Не удалось открыть черновик или версию'));
    });
    return () => controller.abort();
  }, [attempt, compositionId, draftId, versionId]);

  if (recovered) {
    return (
      <>
        <h1>{recovered.title}</h1>
        {recovered.published ? (
          recovered.publication ? (
            <Link
              to={chapterPath(
                { id: recovered.publication.work_id },
                { id: recovered.publication.chapter_id },
              )}
            >
              Открыть издание
            </Link>
          ) : (
            <p role="status">Выпущенная глава удалена.</p>
          )
        ) : (
          <>
            <p role="status">
              Карточка недоступна. Скопируйте текст, чтобы подготовить издание в другой карточке.
            </p>
            <p>{recovered.source}</p>
            {recovered.sections.map((section, index) => (
              <label key={index}>
                {section.title || `Раздел ${index + 1}`}
                <textarea rows={8} readOnly value={section.markdown} />
              </label>
            ))}
          </>
        )}
      </>
    );
  }
  if (error)
    return (
      <>
        <p role="alert">{error}</p>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setError('');
            setAttempt((n) => n + 1);
          }}
        >
          Повторить запрос
        </button>
      </>
    );
  return loaded ? <EditionForm {...loaded} /> : <p role="status">Загружаем данные издания…</p>;
}

export function ElectronicEdition() {
  const { id, draftId: rawDraftId } = useParams();
  const [query] = useSearchParams();
  const compositionId = positiveId(id);
  const versionId = positiveId(query.get('version_id'));
  const draftId = positiveId(rawDraftId);
  useDocumentTitle('Электронное издание');

  return (
    <main className="search-container electronic-edition">
      {draftId || (compositionId && versionId) ? (
        <EditionLoader
          key={`${draftId}/${compositionId}/${versionId}`}
          draftId={draftId}
          compositionId={compositionId}
          versionId={versionId}
        />
      ) : (
        <p role="alert">Выберите сохранённую версию произведения.</p>
      )}
    </main>
  );
}
