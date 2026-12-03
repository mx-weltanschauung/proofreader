import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { HelpList } from '../components/help/HelpLists';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { HELP_KINDS } from '../services/help';
import type { HelpBoardFilters } from '../services/help';
import { joinPathFor } from '../utils/returnUrl';

export function HelpBoard() {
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
  useDocumentTitle('Нужна помощь');
  return (
    <div className="help-page">
      <h1>Нужна помощь</h1>
      <p>Попросите сверить текст, найти источник или дать отзыв на разбор.</p>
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
              Попросить о помощи
            </Link>
            <Link to="/help-requests/subscriptions">Подписки на просьбы</Link>
            <Link to="/mine#help-activity">Мои просьбы и отклики</Link>
          </>
        ) : (
          <Link to={joinPathFor(location.pathname, location.search)}>
            Войти, чтобы попросить о помощи или откликнуться
          </Link>
        )}
      </div>
      {material && (
        <p className="help-line">
          <span>
            {filters.only_open ? 'Открытые просьбы по материалу' : 'Просьбы по материалу'}
          </span>
          <Link to="/help-requests">Вся доска</Link>
        </p>
      )}
      <div className="help-line help-filters">
        <label>
          <span id="help-board-kind">Вид помощи</span>
          <select
            aria-labelledby="help-board-kind"
            value={filters.kind ?? ''}
            onChange={(event) => filter('kind', event.target.value)}
          >
            <option value="">Все виды</option>
            {Object.entries(HELP_KINDS).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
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
          Без откликов
        </label>
      </div>
      <HelpList key={`${user?.id ?? 0}:${location.search}`} filters={filters} />
    </div>
  );
}
