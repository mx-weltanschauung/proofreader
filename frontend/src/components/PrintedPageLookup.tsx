import { useTranslation } from 'react-i18next';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ShelfEdition } from '../types';
import { pagePath } from '../utils/paths';
import { matchingEditions, parsePrintedReference } from '../utils/printedReference';
import {
  printedPageMatchLabel,
  resolvePrintedPage,
  type PrintedPageMatch,
} from '../services/printedPages';
import './PrintedPageLookup.css';

type Reference = NonNullable<ReturnType<typeof parsePrintedReference>>;
type Result =
  | { kind: 'formatHint' | 'editionNotFound' | 'failed' }
  | { kind: 'selectEdition'; reference: Reference; editions: ShelfEdition[] }
  | {
      kind: 'choosePage' | 'noPage';
      matches: PrintedPageMatch[];
      reference: Reference;
      title: string;
    };

export function PrintedPageLookup({ shelves }: { shelves: ShelfEdition[] }) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<Result | null>(null);
  const [pending, setPending] = useState(false);

  async function lookup(shelf: ShelfEdition, reference: Reference) {
    setResult(null);
    setPending(true);

    try {
      const matches = await resolvePrintedPage(shelf, reference);
      if (!inputRef.current) return;
      if (matches.length === 1) {
        const { work, pageNumber } = matches[0];
        navigate(pagePath(work, pageNumber));
      } else {
        setResult({
          kind: matches.length > 1 ? 'choosePage' : 'noPage',
          matches,
          reference,
          title: shelf.edition.title,
        });
      }
    } catch {
      if (inputRef.current) {
        setResult({ kind: 'failed' });
      }
    } finally {
      if (inputRef.current) setPending(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const reference = parsePrintedReference(query);
    if (!reference) {
      setResult({ kind: 'formatHint' });
      return;
    }
    const eligible = matchingEditions(
      reference.source,
      shelves.map((shelf) => shelf.edition),
    );
    const matches = shelves.filter((shelf) => eligible.includes(shelf.edition));
    if (matches.length === 1) {
      void lookup(matches[0], reference);
    } else if (matches.length > 1) {
      setResult({ kind: 'selectEdition', reference, editions: matches });
    } else {
      setResult({ kind: 'editionNotFound' });
    }
  }

  const status = pending
    ? t('lookup.pending')
    : result &&
      ('matches' in result
        ? t(`lookup.${result.kind}`, {
            location: t(result.reference.part ? 'lookup.volumeAndPart' : 'lookup.volume', {
              title: result.title,
              volume: result.reference.volume,
              part: result.reference.part,
            }),
            page: result.reference.page,
          })
        : t(`lookup.${result.kind}`));

  return (
    <section className="printed-page-lookup" aria-label={t('home.printedLookup')}>
      <form onSubmit={submit}>
        <label htmlFor={id}>{t('lookup.reference')}</label>
        <div className="printed-page-lookup-fields">
          <textarea
            ref={inputRef}
            id={id}
            rows={2}
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setResult(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder="Сочинения, 5-е изд., т. 4, с. 358"
            maxLength={1200}
            readOnly={pending}
          />
          <button className="btn btn-primary" type="submit" disabled={pending}>
            {t('lookup.submit')}
          </button>
        </div>
      </form>
      <div className="printed-page-lookup-status" role="status">
        {status}
      </div>
      {result && 'editions' in result && (
        <ul className="printed-page-lookup-options">
          {result.editions.map((shelf) => (
            <li key={shelf.edition.id}>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => {
                  inputRef.current?.focus();
                  void lookup(shelf, result.reference);
                }}
              >
                {shelf.edition.title}
              </button>
            </li>
          ))}
        </ul>
      )}
      {result?.kind === 'choosePage' && (
        <ul className="printed-page-lookup-options">
          {result.matches.map((match) => (
            <li key={match.work.id}>
              <Link className="btn btn-secondary" to={pagePath(match.work, match.pageNumber)}>
                {printedPageMatchLabel(match, result.reference.page, t)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
