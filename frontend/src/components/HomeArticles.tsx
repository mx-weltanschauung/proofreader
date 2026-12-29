import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { HomeArticle } from '../types';
import { publicationDate } from '../utils/documentLabels';
import {
  documentCatalogPath,
  documentPath,
  publishedDocumentSectionPath,
} from '../utils/documentPaths';
import './HomeArticles.css';

export function HomeArticles({ articles }: { articles?: HomeArticle[] }) {
  const { t, i18n } = useTranslation();
  if (!articles?.length) return null;

  return (
    <section className="home-articles" aria-labelledby="home-articles-title">
      <div className="home-section-head home-articles-head">
        <h2 className="home-section-title" id="home-articles-title">
          {t('nav.articles')}
        </h2>
        <Link to={documentCatalogPath()}>
          {t('home.allArticles')} <span aria-hidden="true">→</span>
        </Link>
      </div>
      <div className="home-articles-grid">
        {articles.map((article) => (
          <article className="home-article" key={documentPath(article)}>
            <h3>
              <Link to={`${documentPath(article)}?edition=published`}>{article.title}</Link>
            </h3>
            <div className="home-article-meta">
              <span>{article.author_nickname || t('home.articleEditorial')}</span>
              <time dateTime={article.published_at}>
                {publicationDate(article.published_at, i18n.language)}
              </time>
              {article.sections.map(({ slug, title }) => (
                <Link key={slug} to={documentCatalogPath({ section: slug })}>
                  {title}
                </Link>
              ))}
            </div>
            {article.concepts.length > 0 && (
              <ul className="home-article-concepts" aria-label={t('home.articleConcepts')}>
                {article.concepts.map(({ slug, title, is_primary }) => (
                  <li key={slug}>
                    <Link to={documentCatalogPath({ concept: slug })}>
                      {is_primary ? <strong>{title}</strong> : title}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {article.answer && (
              <p className="home-article-answer">
                <Link to={publishedDocumentSectionPath(article, article.answer.heading_id)}>
                  {article.answer.question}
                </Link>
              </p>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
