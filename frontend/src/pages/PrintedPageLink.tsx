import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { shelfApi } from '../services/api';
import {
  printedPageMatchLabel,
  resolvePrintedPage,
  type PrintedPageMatch,
} from '../services/printedPages';
import { pagePath } from '../utils/paths';
import { parsePrintedPageAddress, type PrintedPageAddress } from '../utils/printedReference';

type Result =
  | { messageKey: string }
  | { matches: PrintedPageMatch[]; source: string; page: string };

export default function PrintedPageLink() {
  const { edition = '', volume = '', folio = '' } = useParams();
  return (
    <PrintedPageTarget
      key={JSON.stringify([edition, volume, folio])}
      {...{ edition, volume, folio }}
    />
  );
}

function PrintedPageTarget({
  edition,
  volume,
  folio,
}: {
  edition: string;
  volume: string;
  folio: string;
}) {
  const { t } = useTranslation('reader');
  const { t: translateCommon } = useTranslation();
  const { search, hash } = useLocation();
  const [result, setResult] = useState<Result | null>(null);
  const address = parsePrintedPageAddress(volume, folio);

  useEffect(() => {
    const reference = parsePrintedPageAddress(volume, folio);
    if (!reference) return;
    let cancelled = false;

    async function resolve(reference: PrintedPageAddress): Promise<Result> {
      const { data } = await shelfApi.get();
      const shelf = data.editions.find(({ edition: item }) => item.url_slug === edition);
      if (!shelf || shelf.edition.volume_numbering === 'order') {
        return { messageKey: 'page.printedEditionMissing' };
      }

      const matches = await resolvePrintedPage(shelf, reference);
      const source = shelf.edition.title;
      return { matches, source, page: reference.page };
    }

    resolve(reference)
      .then((response) => {
        if (!cancelled) setResult(response);
      })
      .catch(() => {
        if (!cancelled) setResult({ messageKey: 'page.printedFailed' });
      });

    return () => {
      cancelled = true;
    };
  }, [edition, volume, folio]);

  const target = ({ work, pageNumber }: PrintedPageMatch) =>
    pagePath(work, pageNumber) + search + hash;

  if (result && 'matches' in result && result.matches.length === 1) {
    return <Navigate replace to={target(result.matches[0])} />;
  }
  if (!address) {
    return <Message text={t('page.printedInvalid')} />;
  }
  if (!result) {
    return (
      <div className="loading-state" role="status">
        {t('page.printedLoading')}
      </div>
    );
  }
  if ('messageKey' in result) return <Message text={t(result.messageKey)} />;
  const location = t('page.printedLocation', { title: result.source, volume: address.volume });
  if (result.matches.length === 0) {
    return <Message text={t('common:lookup.noPage', { location, page: result.page })} />;
  }
  return (
    <div className="error-state">
      <h1>{t('page.printedHeading')}</h1>
      <p>{t('common:lookup.choosePage', { location })}</p>
      <ul className="printed-page-lookup-options">
        {result.matches.map((match) => (
          <li key={match.work.id}>
            <Link to={target(match)}>
              {printedPageMatchLabel(match, result.page, translateCommon)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Message({ text }: { text: string }) {
  const { t } = useTranslation('reader');
  return (
    <div className="error-state">
      <h1>{t('page.printedHeading')}</h1>
      <p>{text}</p>
      <Link to="/" className="back-link">
        {t('page.printedHome')}
      </Link>
    </div>
  );
}
