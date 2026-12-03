import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { chaptersApi, worksApi } from '../services/api';
import { HELP_KINDS, helpApi, helpPath } from '../services/help';
import type { HelpKind } from '../services/help';
import { apiErrorMessage } from '../utils/apiError';
import { numericId } from '../utils/paths';
import { joinPathFor } from '../utils/returnUrl';
import { printedFolio } from '../utils/folio';
import '../components/help/Help.css';

function chapterIds(material: string): [number, number] | null {
  try {
    const url = new URL(material.trim(), window.location.origin);
    if (url.origin !== window.location.origin) return null;
    const match = /^\/works\/([^/]+)\/chapters\/([^/]+)\/?$/.exec(url.pathname);
    if (!match) return null;
    const work = numericId(match[1]);
    const chapter = numericId(match[2]);
    return work && chapter ? [work, chapter] : null;
  } catch {
    return null;
  }
}

function publicationKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

type Span = { id: number; start: string; end: string };

export function HelpRequestForm() {
  const { isAuthenticated } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [kind, setKind] = useState<HelpKind>('proofread');
  const [material, setMaterial] = useState('');
  const [ranges, setRanges] = useState<Span[]>([]);
  const [bounds, setBounds] = useState<{
    key: string;
    start: number;
    end: number;
    page_offset: number;
    numbering_style?: string;
  }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const key = useRef('');
  const nextRange = useRef(0);
  const [work, chapter] = kind !== 'review' ? (chapterIds(material) ?? []) : [];
  const chapterKey = `${work}/${chapter}`;
  const limits = bounds?.key === chapterKey ? bounds : undefined;
  useDocumentTitle('Попросить о помощи');

  useEffect(() => {
    if (!work || !chapter) return;
    let active = true;
    void Promise.all([worksApi.get(work), chaptersApi.get(work, chapter)])
      .then(([volume, section]) => {
        if (active)
          setBounds({
            key: chapterKey,
            start: section.data.start_page,
            end: section.data.end_page,
            page_offset: volume.data.page_offset,
            numbering_style: volume.data.numbering_style,
          });
      })
      .catch(() => {
        // Сервер повторно проверит адрес и диапазоны при публикации.
      });
    return () => {
      active = false;
    };
  }, [work, chapter, chapterKey]);

  if (!isAuthenticated) {
    return (
      <div className="help-page">
        <h1>Попросить о помощи</h1>
        <Link to={joinPathFor(location.pathname, location.search)}>Войти в Читальню</Link>
      </div>
    );
  }

  function changeRange(id: number, field: 'start' | 'end', value: string) {
    setRanges((items) =>
      items.map((item) => (item.id === id ? { ...item, [field]: value } : item)),
    );
  }

  async function publish(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      if (!key.current) key.current = publicationKey();
      const { data: result } = await helpApi.publish({
        key: key.current,
        kind,
        material,
        title: String(data.get('title') ?? ''),
        description: String(data.get('description') ?? ''),
        parts: ranges.map((range) => ({ start: Number(range.start), end: Number(range.end) })),
      });
      navigate(helpPath(result.id));
    } catch (err) {
      setError(apiErrorMessage(err, 'Не удалось отправить просьбу. Попробуйте ещё раз'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="help-page">
      <Link to="/help-requests">К доске просьб</Link>
      <h1>Попросить о помощи</h1>
      <p>Просьба появится на доске после проверки редакцией.</p>
      <form className="help-form" onSubmit={(event) => void publish(event)}>
        <label>
          <span id="help-kind-label">Вид помощи</span>
          <select
            aria-labelledby="help-kind-label"
            value={kind}
            onChange={(event) => {
              const next = event.target.value as HelpKind;
              setKind(next);
              if (next === 'review') setRanges([]);
            }}
          >
            {Object.entries(HELP_KINDS).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Заголовок
          <input name="title" required maxLength={160} placeholder="Сверить сноски в главе" />
        </label>
        <label>
          {kind === 'review' ? 'Ссылка на ваш разбор' : 'Ссылка на материал'}
          <input
            value={material}
            required
            maxLength={2048}
            onChange={(event) => {
              setMaterial(event.target.value);
              if (!chapterIds(event.target.value)) setRanges([]);
            }}
            aria-describedby="help-material-hint"
          />
          <span className="help-meta" id="help-material-hint">
            {kind === 'review'
              ? 'Если разбор в черновике, ссылку увидите только вы'
              : 'Скопируйте адрес тома, главы или страницы в Читальне. Для работы по частям нужна ссылка на главу'}
          </span>
        </label>
        <label>
          <span id="help-description-label">Что нужно сделать и какой результат вы ждёте</span>
          <textarea
            aria-labelledby="help-description-label"
            name="description"
            rows={5}
            required
            maxLength={4000}
            placeholder="Сверить сноски на с. 24–28 и отметить расхождения"
          />
          {kind === 'review' && (
            <span className="help-meta">
              Описание увидят все читатели. Оставьте текст черновика в разборе
            </span>
          )}
        </label>
        {!!chapter && (
          <fieldset>
            <legend>Диапазоны по главе</legend>
            {limits && (
              <p className="help-meta">
                Полосы главы {limits.start}–{limits.end}
                {(limits.page_offset !== 0 || limits.numbering_style === 'roman') &&
                  printedFolio(limits.start, limits) &&
                  printedFolio(limits.end, limits) && (
                    <>
                      {' '}
                      · Печатные страницы {printedFolio(limits.start, limits)}–
                      {printedFolio(limits.end, limits)}
                    </>
                  )}
              </p>
            )}
            {ranges.map((range, index) => (
              <div className="help-range" key={range.id}>
                <label>
                  Первая полоса
                  <input
                    aria-label={`Первая полоса, часть ${index + 1}`}
                    type="number"
                    min={limits?.start ?? 1}
                    max={limits?.end}
                    required
                    value={range.start}
                    onChange={(event) => changeRange(range.id, 'start', event.target.value)}
                  />
                </label>
                <label>
                  Последняя полоса
                  <input
                    aria-label={`Последняя полоса, часть ${index + 1}`}
                    type="number"
                    min={range.start || limits?.start || 1}
                    max={limits?.end}
                    required
                    value={range.end}
                    onChange={(event) => changeRange(range.id, 'end', event.target.value)}
                  />
                </label>
                <button
                  className="btn btn-ghost btn-sm"
                  type="button"
                  onClick={() => setRanges((items) => items.filter((item) => item.id !== range.id))}
                >
                  Убрать диапазон
                </button>
              </div>
            ))}
            {ranges.length < 24 && (
              <button
                className="btn btn-secondary btn-sm"
                type="button"
                onClick={() => {
                  const id = nextRange.current++;
                  setRanges((items) => [...items, { id, start: '', end: '' }]);
                }}
              >
                Добавить диапазон
              </button>
            )}
          </fieldset>
        )}
        {error && <p role="alert">{error}</p>}
        <div>
          <button className="btn btn-primary" disabled={busy}>
            {busy ? 'Отправляем…' : 'Отправить на проверку'}
          </button>
        </div>
      </form>
    </div>
  );
}
