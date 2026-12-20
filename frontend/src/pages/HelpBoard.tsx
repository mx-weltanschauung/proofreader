import { useTranslation } from 'react-i18next';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { HelpList } from '../components/help/HelpLists';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { HELP_KINDS } from '../services/help';
import type { HelpBoardFilters } from '../services/help';
import { joinPathFor } from '../utils/returnUrl';

export function HelpBoard() {
  const { t } = useTranslation('helpRequests');
  const { isAuthenticated, user } = useAuth();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind');
  const material = params.get('material') ?? undefined;
  const filters: HelpBoardFilters = {
    kind: kind === 'proofread' || kind === 'source' || kind === 'review' ? kind : undefined,
    material,
    no_offers: params.get('no_offers') === 'true' || undefined,
    only_open: params.get('only_open') === 'true' || undefined,
  };
  function filter(name: string, value: string) {
    setParams(
      (previous) => {
        const updated = new URLSearchParams(previous);
        if (value) updated.set(name, value);
        else updated.delete(name);
        return updated;
      },
      { replace: true },
    );
  }
  useDocumentTitle(t('board.heading'));
  return (
    <div className="help-page">
      <h1>{t('board.heading')}</h1>
      <p>{t('board.intro')}</p>
      <div className="help-line">
        {isAuthenticated ? (
          <>
            <Link
              className="btn btn-primary"
              to={
                material
                  ? `/help-requests/new?${new URLSearchParams({ material })}`
                  : '/help-requests/new'
              }
            >
              {t('board.create')}
            </Link>
            <Link to="/help-requests/subscriptions">{t('board.subscriptions')}</Link>
            <Link to="/mine#help-activity">{t('board.activity')}</Link>
          </>
        ) : (
          <Link to={joinPathFor(location.pathname, location.search)}>{t('board.signIn')}</Link>
        )}
      </div>
      {material && (
        <p className="help-line">
          <span>{filters.only_open ? t('board.openForMaterial') : t('board.forMaterial')}</span>
          <Link to="/help-requests">{t('board.all')}</Link>
        </p>
      )}
      <div className="help-line help-filters">
        <label>
          <span id="help-board-kind">{t('board.kind')}</span>
          <select
            aria-labelledby="help-board-kind"
            value={filters.kind ?? ''}
            onChange={(event) => filter('kind', event.target.value)}
          >
            <option value="">{t('board.allKinds')}</option>
            {Object.keys(HELP_KINDS).map((value) => (
              <option key={value} value={value}>
                {t(`kind.${value}`)}
              </option>
            ))}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={filters.no_offers ?? false}
            onChange={(event) => filter('no_offers', event.target.checked ? 'true' : '')}
          />{' '}
          {t('board.noOffers')}
        </label>
      </div>
      <HelpList key={`${user?.id ?? 0}:${location.search}`} filters={filters} />
    </div>
  );
}
