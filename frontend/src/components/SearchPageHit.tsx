import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import type { SearchPage } from '../types';
import { splitSnippet } from '../utils/snippet';
import { chapterPath, pagePath } from '../utils/paths';

function pageHref(work: { id: number; slug?: string }, page: number, q: string): string {
  return `${pagePath(work, page)}?${new URLSearchParams({ q }).toString()}`;
}

function Snippet({ text }: { text: string }) {
  return (
    <p className="search-page-snippet">
      {splitSnippet(text).map((part, i) =>
        part.hit ? (
          <mark key={i} className="search-hit">
            {part.text}
          </mark>
        ) : (
          <Fragment key={i}>{part.text}</Fragment>
        ),
      )}
    </p>
  );
}

/**
 * Одна найденная полоса: колонцифра-ссылкой, ближайшая глава и отрывок. Один
 * компонент на оба места, где полосы показываются, — строку тома в общей
 * выдаче и список полос внутри тома: форма ответа у них одна (SearchPage), и
 * выглядеть они обязаны одинаково. Колонцифру считает вызывающий: в томе она
 * берётся из работы, в списке томов — из самой строки тома.
 */
export function PageHit({
  work,
  q,
  page,
  folio,
}: {
  work: { id: number; slug?: string };
  q: string;
  page: SearchPage;
  folio: string;
}) {
  return (
    <li className={`search-page ${page.is_apparatus ? 'is-apparatus' : ''}`}>
      <Link to={pageHref(work, page.page_number, q)} className="search-page-number">
        {folio}
      </Link>
      {page.chapter_title &&
        (page.chapter_id === null ? (
          <span className="search-page-chapter">{page.chapter_title}</span>
        ) : (
          // SearchPage не несёт слаг главы (в отличие от SearchChapter в
          // общем каталоге ниже) — сервер его для этой строки не шлёт,
          // адрес выходит с голым номером главы.
          <Link to={chapterPath(work, { id: page.chapter_id })} className="search-page-chapter">
            {page.chapter_title}
          </Link>
        ))}
      <Snippet text={page.snippet} />
    </li>
  );
}
