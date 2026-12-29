import { useTranslation } from 'react-i18next';
import { useEditionVolumes } from '../hooks/useEditionVolumes';
import { volumeContentsName } from '../utils/volumeLabel';
import { useAuthorListing } from '../hooks/useAuthorListing';
import { authorBibliographyApi } from '../services/authorBibliography';
import type { AuthorEdition } from '../types';
import { AuthorListingStatus, AuthorPagination } from './AuthorFilters';
import { PublicationList } from './PublicationList';
import './PublicationCatalog.css';

export function AuthorPublications({
  slug,
  editions,
}: {
  slug: string;
  editions: AuthorEdition[];
}) {
  const { t } = useTranslation();
  const listing = useAuthorListing(slug, 'publications', authorBibliographyApi.publications);
  const { data, filters } = listing;
  const editionId = filters.get('edition_id');
  const selectedEdition =
    editionId === null && editions.length === 1
      ? editions[0]
      : editions.find(({ id }) => String(id) === editionId);
  const { volumes, failed, retry } = useEditionVolumes(selectedEdition?.id);
  const workId = filters.get('work_id') ?? '';
  const volumeKnown = volumes?.some(({ id }) => String(id) === workId);
  return (
    <section className="author-publications">
      <form
        className="author-filters author-filter-row"
        key={filters.toString()}
        onSubmit={(event) => {
          event.preventDefault();
          listing.apply(new FormData(event.currentTarget));
        }}
      >
        <label className="author-filter-search">
          {t('catalog:author.title')}
          <input type="search" name="q" maxLength={300} defaultValue={filters.get('q') ?? ''} />
        </label>
        <label>
          {t('catalog:author.authorship')}
          <select
            name="authorship"
            defaultValue={filters.get('authorship') ?? ''}
            onChange={(e) => listing.applyForm(e.currentTarget.form)}
          >
            <option value="">{t('catalog:author.allPublications')}</option>
            <option value="solo">{t('catalog:author.solo')}</option>
            <option value="joint">{t('catalog:author.joint')}</option>
          </select>
        </label>
        {(editions.length > 1 || filters.has('edition_id')) && (
          <label>
            {t('catalog:author.edition')}
            <select
              name="edition_id"
              defaultValue={filters.get('edition_id') ?? ''}
              onChange={(e) => {
                const form = e.currentTarget.form;
                if (!form?.reportValidity()) return;
                const values = new FormData(form);
                values.delete('work_id');
                listing.apply(values);
              }}
            >
              <option value="">{t('catalog:author.allEditions')}</option>
              {editions.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {(selectedEdition || workId) && (
          <label>
            {t('catalog:author.volume')}
            <select
              key={`${selectedEdition?.id}:${volumeKnown}`}
              name="work_id"
              defaultValue={workId}
              onChange={(e) => listing.applyForm(e.currentTarget.form)}
            >
              <option value="">{t('catalog:author.allVolumes')}</option>
              {workId && !volumeKnown && (
                <option value={workId}>{t('catalog:author.selectedVolume')}</option>
              )}
              {volumes?.map((volume) => (
                <option key={volume.id} value={volume.id}>
                  {volumeContentsName(volume, t)}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="author-publication-actions">
          <button type="submit" className="btn btn-primary btn-sm">
            {t('catalog:author.find')}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={(event) => {
              event.currentTarget.form?.reset();
              listing.apply(new FormData());
            }}
          >
            {t('catalog:author.reset')}
          </button>
        </div>
      </form>
      {failed && (
        <AuthorListingStatus
          error={t('catalog:author.volumesFailed')}
          retry={retry}
          loading=""
          empty={false}
        />
      )}
      <AuthorListingStatus
        error={listing.error}
        retry={listing.retry}
        loading={t('catalog:author.loadingPublications')}
        empty={data ? data.publications.length === 0 && t('catalog:author.noPublications') : ''}
      />
      {data && data.publications.length > 0 && (
        <PublicationList publications={data.publications} withinEdition={editions.length === 1} />
      )}
      <AuthorPagination previous={listing.previous} next={listing.next} />
    </section>
  );
}
