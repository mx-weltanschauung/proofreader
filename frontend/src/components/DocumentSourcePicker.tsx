import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  chaptersApi,
  documentCatalogApi,
  documentsApi,
  searchApi,
  worksApi,
  type DocumentKey,
} from '../services/api';
import type { CatalogItem, SearchChapter } from '../types';
import {
  documentPath,
  documentSectionHash,
  documentVersionPath,
  parseDocumentPath,
  publishedDocumentSectionPath,
} from '../utils/documentPaths';
import {
  looksLikePrivateArticle,
  parseBookQuote,
  parseCorpusSource,
  sourceLink,
  sourceQuote,
  sourceArticleText,
  type ArticleExcerpt,
} from '../utils/documentInsertion';
import { chapterPath } from '../utils/paths';
import { CutPicker, type CutPickerProps } from './CutPicker';
import { ArticleSourceText } from './ArticleSourceText';
import './DocumentSourcePicker.css';

type CorpusAddress = NonNullable<ReturnType<typeof parseCorpusSource>>;
type ArticleAddress = NonNullable<ReturnType<typeof parseDocumentPath>>;

interface CorpusSource {
  kind: 'chapter';
  title: string;
  detail?: string;
  href: string;
  workId: number;
  chapterId: number | null;
  startPage?: number;
}

interface ArticleSource {
  kind: 'article';
  title: string;
  author: string;
  address: ArticleAddress;
  reading?: { html: string; version: number };
}

type Source = CorpusSource | ArticleSource;
type Tab = 'chapter' | 'article';
type Choice =
  | { kind: 'link'; source: Source; label: string; section: string; chooseSection: boolean }
  | { kind: 'articleQuote'; source: ArticleSource; excerpt?: ArticleExcerpt }
  | { kind: 'bookQuote'; quote: string; signature: string; address: CorpusAddress }
  | { kind: 'cut'; initial?: CutPickerProps['initial'] };

interface Props {
  selectedText: string;
  onInsert: (markdown: string, block: boolean) => void;
  onClose: () => void;
  prepareDocument: CutPickerProps['prepareDocument'];
  needsDraft: boolean;
  draftTitle: string;
  onDraftTitleChange: (title: string) => void;
}

function corpusSearchResult(item: SearchChapter): CorpusSource {
  return {
    kind: 'chapter',
    title: item.title,
    detail: [item.work_title, item.edition_title].filter(Boolean).join(', '),
    href: chapterPath({ id: item.work_id, slug: item.work_slug }, item),
    workId: item.work_id,
    chapterId: item.id,
  };
}

function articleSearchResult(item: CatalogItem): ArticleSource {
  return {
    kind: 'article',
    title: item.title,
    author: item.author_nickname,
    address: {
      slug: item.slug,
      nickname: item.author_nickname,
      revision: undefined,
      headingId: '',
    },
  };
}

function articleHref(
  address: ArticleAddress,
  section = address.headingId,
  version = address.revision,
) {
  const key = { slug: address.slug, author_nickname: address.nickname };
  if (version)
    return documentVersionPath(key, version) + (section ? documentSectionHash(section) : '');
  if (section) return publishedDocumentSectionPath(key, section);
  return `${documentPath(key)}?edition=published`;
}

async function readArticle(address: ArticleAddress, signal: AbortSignal): Promise<ArticleSource> {
  const options = { anonymous: true, signal };
  if (address.revision !== undefined) {
    const { data } = await documentsApi.version(address, address.revision, signal, options);
    return {
      kind: 'article',
      address,
      title: data.title,
      author: data.author_nickname,
      reading: { html: data.html_content, version: data.version_no },
    };
  }
  const { data } = await documentsApi.view(address, 'published', options);
  if (!data.publication) throw new Error('Missing publication');
  return {
    kind: 'article',
    address,
    title: data.title,
    author: data.author_nickname,
    reading: { html: data.html_content, version: data.publication.version_no },
  };
}

async function readCorpus(address: CorpusAddress, signal: AbortSignal): Promise<CorpusSource> {
  const { workId, chapterId, pageNumber, endPage, hrefSuffix } = address;
  const options = { anonymous: true, signal };
  const [{ data: work }, chapter, pageMap] = await Promise.all([
    worksApi.get(workId, undefined, options),
    chapterId
      ? chaptersApi.get(workId, chapterId, signal, options).then(({ data }) => data)
      : undefined,
    pageNumber !== undefined
      ? worksApi.pageMap(workId, options).then(({ data }) => data)
      : undefined,
  ]);
  if (pageNumber !== undefined) {
    const last = endPage ?? pageNumber;
    const min = Math.min(pageNumber, last);
    const max = Math.max(pageNumber, last);
    if (
      (chapter && (min < chapter.start_page || max > chapter.end_page)) ||
      pageMap?.filter((page) => page.page_number >= min && page.page_number <= max).length !==
        max - min + 1
    ) {
      throw new Error('Unavailable pages');
    }
  }
  return {
    kind: 'chapter',
    title: chapter?.title ?? work.title,
    detail: chapter
      ? [work.title, work.edition_title].filter(Boolean).join(', ')
      : work.edition_title,
    href: chapter ? chapterPath(work, chapter) + hrefSuffix : address.href,
    workId,
    chapterId,
    startPage: pageNumber ?? chapter?.start_page,
  };
}

export function DocumentSourcePicker({
  selectedText,
  onInsert,
  onClose,
  prepareDocument,
  needsDraft,
  draftTitle,
  onDraftTitleChange,
}: Props) {
  const { t } = useTranslation('articles');
  const dialog = useRef<HTMLDialogElement>(null);
  const queryInput = useRef<HTMLTextAreaElement>(null);
  const headingId = useId();
  const request = useRef<AbortController>();
  const [tab, setTab] = useState<Tab>('chapter');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Source[]>();
  const [offset, setOffset] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [choice, setChoice] = useState<Choice>();
  const [pending, setPending] = useState(false);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState('');
  const returnToQuery = useRef(false);

  useLayoutEffect(() => {
    dialog.current?.showModal();
    queryInput.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (!choice && returnToQuery.current) {
      returnToQuery.current = false;
      queryInput.current?.focus();
    }
  }, [choice]);
  useEffect(() => () => request.current?.abort(), []);

  const close = () => {
    if (writing) return;
    dialog.current?.close();
    onClose();
  };

  const finish = (markdown: string, block: boolean) => {
    dialog.current?.close();
    onInsert(markdown, block);
  };

  function resetResults() {
    request.current?.abort();
    setPending(false);
    setResults(undefined);
    setOffset(0);
    setHasNext(false);
    setError('');
  }

  function run(
    action: (signal: AbortSignal) => Promise<() => void>,
    failed = 'source.unavailable',
  ) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setPending(true);
    void action(controller.signal)
      .then((apply) => {
        if (!controller.signal.aborted) apply();
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(failed);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPending(false);
      });
  }

  function search(nextOffset = 0) {
    const input = query.trim();
    const bookQuote = parseBookQuote(input);
    if (bookQuote) {
      run(async (signal) => {
        await readCorpus(bookQuote.source, signal);
        return () => setChoice({ kind: 'bookQuote', ...bookQuote, address: bookQuote.source });
      });
      return;
    }
    const address = parseDocumentPath(input);
    if (address) {
      run(async (signal) => {
        const source =
          address.revision || address.headingId
            ? await readArticle(address, signal)
            : { kind: 'article' as const, address, ...(await readSummary(address, signal)) };
        return () => {
          setTab('article');
          setResults([source]);
          setOffset(0);
          setHasNext(false);
        };
      });
      return;
    }
    const corpus = parseCorpusSource(input);
    if (corpus) {
      run(async (signal) => {
        const source = await readCorpus(corpus, signal);
        return () => {
          setTab('chapter');
          setResults([source]);
          setOffset(0);
          setHasNext(false);
        };
      });
      return;
    }
    // Адреса и вставки с лишними строками могут содержать ключ приватного доступа.
    if (looksLikePrivateArticle(input) || /\/documents\//i.test(input)) {
      setError('source.publicArticleAddress');
      return;
    }
    if (/[\n\r]/.test(input) || /^(?:\/|\w+:\/\/)/.test(input)) {
      setError('source.unavailable');
      return;
    }
    if ([...input].length < 2) {
      setError('cut.shortQuery');
      return;
    }
    run(async (signal) => {
      const options = { anonymous: true, signal };
      if (tab === 'chapter') {
        const { data } = await searchApi.search(input, undefined, options);
        return () => setResults(data.chapters.map(corpusSearchResult));
      }
      const { data } = await documentCatalogApi.list(
        { q: input, offset: String(nextOffset) },
        options,
      );
      return () => {
        setResults(data.items.map(articleSearchResult));
        setOffset(nextOffset);
        setHasNext(nextOffset + data.items.length < data.total);
      };
    }, 'common:error.search.failed');
  }

  function openLink(source: Source) {
    setChoice({
      kind: 'link',
      source,
      label: selectedText || source.title,
      section: source.kind === 'article' ? source.address.headingId : '',
      chooseSection: false,
    });
  }

  function chooseSection(current: Extract<Choice, { kind: 'link' }>) {
    if (current.source.kind !== 'article') return;
    const source = current.source;
    if (source.reading) {
      setChoice({ ...current, chooseSection: true });
      return;
    }
    run(async (signal) => {
      const withReading = await readArticle(source.address, signal);
      return () => setChoice({ ...current, source: withReading, chooseSection: true });
    });
  }

  function insertLink(current: Extract<Choice, { kind: 'link' }>) {
    const { source, section, label } = current;
    run(async (signal) => {
      if (source.kind === 'chapter') {
        const address = parseCorpusSource(source.href);
        if (!address) throw new Error('Missing source address');
        const fresh = await readCorpus(address, signal);
        return () => finish(sourceLink(label, fresh.href), false);
      }
      await readSummary(source.address, signal);
      return () => finish(sourceLink(label, articleHref(source.address, section)), false);
    });
  }

  function openQuote(source: Source) {
    if (source.kind === 'article') {
      run(async (signal) => {
        const reading = source.reading ? source : await readArticle(source.address, signal);
        return () => setChoice({ kind: 'articleQuote', source: reading });
      });
    } else if (source.startPage !== undefined) {
      setChoice({ kind: 'cut', initial: { workId: source.workId, pageNumber: source.startPage } });
    } else if (source.chapterId !== null) {
      const chapterId = source.chapterId;
      run(async (signal) => {
        const { data } = await chaptersApi.get(source.workId, chapterId, signal, {
          anonymous: true,
        });
        return () =>
          setChoice({
            kind: 'cut',
            initial: { workId: source.workId, pageNumber: data.start_page },
          });
      });
    }
  }

  function back() {
    request.current?.abort();
    setPending(false);
    setError('');
    returnToQuery.current = true;
    setChoice(undefined);
  }

  const articleQuote = choice?.kind === 'articleQuote' ? choice : undefined;
  const articleSignature = articleQuote
    ? [articleQuote.source.title, articleQuote.source.author || t('source.editorial')].join(', ')
    : '';

  return createPortal(
    <dialog
      ref={dialog}
      className="source-picker"
      aria-labelledby={headingId}
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header className="source-picker-header">
        <h2 id={headingId}>{t('source.open')}</h2>
        <button type="button" onClick={close} disabled={writing} aria-label={t('cut.close')}>
          ×
        </button>
      </header>

      {!choice && (
        <>
          <div className="source-picker-tabs" role="group" aria-label={t('source.kind')}>
            {(['chapter', 'article'] as const).map((type) => (
              <button
                type="button"
                key={type}
                aria-pressed={tab === type}
                onClick={() => {
                  if (tab === type) return;
                  setTab(type);
                  resetResults();
                }}
              >
                {t(`source.${type}`)}
              </button>
            ))}
          </div>
          <label>
            {t('source.query')}
            <textarea
              rows={2}
              ref={queryInput}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                resetResults();
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  search();
                }
              }}
            />
          </label>
          <div className="source-picker-actions">
            <button type="button" onClick={() => search()}>
              {t('cut.find')}
            </button>
            {tab === 'chapter' && (
              <button
                type="button"
                onClick={() => {
                  request.current?.abort();
                  setPending(false);
                  setError('');
                  setChoice({ kind: 'cut' });
                }}
              >
                {t('source.pickVolume')}
              </button>
            )}
          </div>
          {results?.length === 0 && <p role="status">{t('source.noResults')}</p>}
          {results && results.length > 0 && (
            <ul className="source-picker-results">
              {results.map((source) => (
                <li key={source.kind === 'chapter' ? source.href : articleHref(source.address)}>
                  <strong>{source.title}</strong>
                  <div>
                    {source.kind === 'chapter'
                      ? source.detail
                      : source.author || t('source.editorial')}
                  </div>
                  <div className="source-picker-actions">
                    <button type="button" onClick={() => openLink(source)} disabled={pending}>
                      {t('source.insertLink')}
                    </button>
                    <button type="button" onClick={() => openQuote(source)} disabled={pending}>
                      {t('source.insertQuote')}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {(offset > 0 || hasNext) && (
            <div className="source-picker-actions">
              <button
                type="button"
                onClick={() => search(Math.max(0, offset - 50))}
                disabled={offset === 0 || pending}
              >
                {t('source.previousResults')}
              </button>
              <button
                type="button"
                onClick={() => search(offset + 50)}
                disabled={!hasNext || pending}
              >
                {t('source.nextResults')}
              </button>
            </div>
          )}
        </>
      )}

      {choice?.kind === 'link' && (
        <>
          <p>{choice.source.title}</p>
          <label>
            {t('source.linkText')}
            <input
              value={choice.label}
              autoFocus
              onChange={(event) => setChoice({ ...choice, label: event.target.value })}
            />
          </label>
          {choice.source.kind === 'article' &&
            (choice.chooseSection && choice.source.reading ? (
              <label>
                {t('source.section')}
                <select
                  value={choice.section}
                  onChange={(event) => setChoice({ ...choice, section: event.target.value })}
                >
                  <option value="">{t('source.wholeArticle')}</option>
                  {sourceArticleText(choice.source.reading.html, choice.source.title).sections.map(
                    ({ id, title }) => (
                      <option key={id} value={id}>
                        {title}
                      </option>
                    ),
                  )}
                </select>
              </label>
            ) : (
              <button type="button" onClick={() => chooseSection(choice)} disabled={pending}>
                {t('source.pickSection')}
              </button>
            ))}
          <div className="source-picker-actions">
            <button
              type="button"
              onClick={() => insertLink(choice)}
              disabled={pending || !choice.label.trim()}
            >
              {t('source.insertLink')}
            </button>
          </div>
        </>
      )}

      {articleQuote?.source.reading && (
        <>
          <p>{articleSignature}</p>
          <p>{t('source.selectExcerpt')}</p>
          <ArticleSourceText
            html={articleQuote.source.reading.html}
            title={articleQuote.source.title}
            onExcerpt={(excerpt) => setChoice({ ...articleQuote, excerpt })}
          />
          <p>{t('source.quoteCopy')}</p>
          {articleQuote.excerpt && <blockquote>{articleQuote.excerpt.text}</blockquote>}
          <button
            type="button"
            disabled={!articleQuote.excerpt || pending}
            onClick={() => {
              const { excerpt, source } = articleQuote;
              if (!excerpt || !source.reading) return;
              const href = articleHref(
                source.address,
                excerpt.section ?? '',
                source.reading.version,
              );
              run(async (signal) => {
                await readSummary(source.address, signal);
                return () => finish(sourceQuote(excerpt.text, articleSignature, href), true);
              });
            }}
          >
            {t('source.insertQuote')}
          </button>
        </>
      )}

      {choice?.kind === 'bookQuote' && (
        <>
          <blockquote className="source-quote-preview">{choice.quote}</blockquote>
          <p>{choice.signature}</p>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              run(async (signal) => {
                const source = await readCorpus(choice.address, signal);
                return () => finish(sourceQuote(choice.quote, choice.signature, source.href), true);
              })
            }
          >
            {t('source.insertQuote')}
          </button>
        </>
      )}

      {choice?.kind === 'cut' && (
        <>
          {needsDraft && (
            <label>
              {t('form.title')}
              <input
                value={draftTitle}
                disabled={writing}
                onChange={(event) => onDraftTitleChange(event.target.value)}
              />
            </label>
          )}
          <CutPicker
            prepareDocument={prepareDocument}
            initial={choice.initial}
            needsDraft={needsDraft}
            onBusyChange={setWriting}
            onClose={back}
            onInsert={(cutId) => finish(`<cut id="${cutId}">`, true)}
          />
        </>
      )}

      {choice && choice.kind !== 'cut' && (
        <button type="button" className="source-picker-back" onClick={back}>
          {t('source.back')}
        </button>
      )}
      {pending && <p role="status">{t('common:loading.route')}</p>}
      {error && (
        <p role="alert" className="cut-picker-error">
          {t(error)}
        </p>
      )}
    </dialog>,
    document.body,
  );
}

async function readSummary(key: DocumentKey, signal: AbortSignal) {
  const { data } = await documentsApi.publishedSummary(key, signal);
  return { title: data.title, author: data.author_nickname };
}
