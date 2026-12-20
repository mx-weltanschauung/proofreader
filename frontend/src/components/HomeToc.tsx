import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ClosedBadge } from './ClosedBadge';
import type { EventOrganizationSummary } from '../types';
import type { HomeLayout } from '../utils/homeLayout';
import { DEFAULT_SECTION, organizationAnchor, splitAuthor } from '../utils/homeLayout';
import { volumeCountLabel } from '../utils/editionCaption';
import './HomeToc.css';

interface Row {
  key: string;
  href: string;
  author: string;
  rest?: string;
  count?: string;
  closed?: boolean;
}

interface Column {
  key: string;
  title: string;
  rows: Row[];
}

const orgRow = (o: EventOrganizationSummary, t: TFunction): Row => ({
  key: `org-${o.id}`,
  href: `#${organizationAnchor(o)}`,
  author: o.title,
  count: t('home.eventsCount', { count: o.events_total }),
});

/** Карточки уже показывают, какие собрания доступны. Над ними нужны только переходы к разделам. */
function SectionLinks({ layout }: { layout: HomeLayout }) {
  const { t } = useTranslation();
  const links = [];
  for (const section of layout.sections) {
    const main = section.name === DEFAULT_SECTION && section.authors.length > 0;
    links.push({
      anchor: section.anchor,
      title: main
        ? t('home.authors')
        : section.defaultLabel
          ? t('home.defaultSection')
          : section.name,
    });
    if (section.authors.length && section.shelves.length) {
      links.push({
        anchor: `${section.anchor}-more`,
        title: main
          ? t('home.otherEditions')
          : t('home.editionsInSection', { section: section.name }),
      });
    }
  }
  if (layout.journals.length) links.push({ anchor: 'zhurnaly', title: t('home.journals') });
  if (layout.looseOrganizations.length) links.push({ anchor: 'sezdy', title: t('home.events') });
  if (layout.looseWorks.length) links.push({ anchor: 'vne-sobraniy', title: t('home.standalone') });
  if (links.length < 2) return null;
  return (
    <nav className="home-section-links" aria-label={t('home.contents')}>
      {links.map(({ anchor, title }) => (
        <a key={anchor} href={`#${anchor}`}>
          {title}
        </a>
      ))}
    </nav>
  );
}

export function HomeToc({ layout }: { layout: HomeLayout }) {
  const { t } = useTranslation();
  if (layout.sections.some((section) => section.authors.length))
    return <SectionLinks layout={layout} />;
  const columns: Column[] = layout.sections.map((section) => ({
    key: section.anchor,
    title: section.defaultLabel ? t('home.defaultSection') : section.name,
    rows: [
      ...section.shelves.map(({ edition, volumes, anchor, shortTitle }) => {
        const { author, rest } = splitAuthor(shortTitle);
        return {
          key: `ed-${edition.id}`,
          href: `#${anchor}`,
          author,
          rest,
          count: volumeCountLabel(volumes, t),
          closed: edition.closed,
        };
      }),
      ...section.organizations.map((org) => orgRow(org, t)),
    ],
  }));
  if (layout.journals.length > 0) {
    columns.push({
      key: 'zhurnaly',
      title: t('home.journals'),
      rows: layout.journals.map((j) => ({
        key: `j-${j.id}`,
        href: '#zhurnaly',
        author: j.title,
        count: t('home.journalIssues', { count: j.issues_total }),
        closed: j.closed,
      })),
    });
  }
  if (layout.looseOrganizations.length > 0) {
    columns.push({
      key: 'sezdy',
      title: t('home.events'),
      rows: layout.looseOrganizations.map((org) => orgRow(org, t)),
    });
  }
  if (layout.looseWorks.length > 0) {
    columns.push({
      key: 'vne-sobraniy',
      title: t('home.standalone'),
      rows: layout.looseWorks.map((w) => ({
        key: `w-${w.id}`,
        href: '#vne-sobraniy',
        author: w.title,
      })),
    });
  }
  if (columns.length === 0) return null;

  return (
    <nav className="home-toc" aria-label={t('home.contents')}>
      {columns.map((column) => (
        <div className="home-toc-col" key={column.key}>
          {/* Не заголовок: оглавление стоит выше разделов, и те же имена
              заголовками ниже обход по заголовкам прошёл бы дважды. */}
          <p className="home-toc-title" id={`toc-${column.key}`}>
            {column.title}
          </p>
          <ul aria-labelledby={`toc-${column.key}`}>
            {column.rows.map((row) => (
              <li key={row.key}>
                <a href={row.href}>
                  <b>{row.author}</b>
                  {row.rest && (
                    <>
                      {' '}
                      <span className="home-toc-rest">{row.rest}</span>
                    </>
                  )}
                </a>
                {row.closed && <ClosedBadge />}
                {row.count && <span className="home-toc-count">{row.count}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}
