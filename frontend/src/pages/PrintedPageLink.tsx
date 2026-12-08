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

type Result = { message: string } | { matches: PrintedPageMatch[]; source: string; page: string };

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
        return { message: 'Собрание с таким адресом не найдено' };
      }

      const matches = await resolvePrintedPage(shelf, reference);
      const source = `${shelf.edition.title} · т.\u00a0${reference.volume}`;
      return { matches, source, page: reference.page };
    }

    resolve(reference)
      .then((response) => {
        if (!cancelled) setResult(response);
      })
      .catch(() => {
        if (!cancelled) setResult({ message: 'Не удалось открыть ссылку. Обновите страницу' });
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
    return <Message text="Проверьте номер тома и страницы в ссылке" />;
  }
  if (!result) {
    return (
      <div className="loading-state" role="status">
        Ищем печатную страницу…
      </div>
    );
  }
  if ('message' in result) return <Message text={result.message} />;
  if (result.matches.length === 0) {
    return <Message text={`${result.source}. Страница ${result.page} не найдена`} />;
  }
  return (
    <div className="error-state">
      <h1>Печатная страница</h1>
      <p>{result.source}. Выберите нужную полосу</p>
      <ul className="printed-page-lookup-options">
        {result.matches.map((match) => (
          <li key={match.work.id}>
            <Link to={target(match)}>{printedPageMatchLabel(match, result.page)}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Message({ text }: { text: string }) {
  return (
    <div className="error-state">
      <h1>Печатная страница</h1>
      <p>{text}</p>
      <Link to="/" className="back-link">
        На&nbsp;главную
      </Link>
    </div>
  );
}
