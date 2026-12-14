import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { canEdit, useAuth } from '../hooks/useAuth';
import { API_BASE_URL } from '../services/api';
import { FeatureHint } from './FeatureHint';
import './DownloadMenu.css';

/** Форматы в порядке убывания пользы для читателя. */
const FORMATS = [
  { id: 'epub', name: 'EPUB', hint: 'читалки и телефоны' },
  { id: 'fb2', name: 'FB2', hint: 'читалки, привычные по флибусте' },
  { id: 'pdf', name: 'PDF', hint: 'постранично, для печати' },
  { id: 'md', name: 'Markdown', hint: 'исходный текст по полосам' },
  {
    id: 'md-printed-pages',
    name: 'Markdown с печатными страницами',
    hint: 'абзацы как при чтении',
  },
  { id: 'html', name: 'HTML', hint: 'открыть в браузере' },
] as const;

const PROOFREADING_FORMAT = 'proofreading';

const REMEMBERED_FORMAT = 'download-format';

interface DownloadMenuProps {
  electronic?: boolean;
  /** Путь маршрута скачивания без параметра format. */
  href: string;
  label?: string;
  risHref?: string;
  /** Есть звук — отдельный пункт, плейлист .m3u. Запоминание формата на него
   *  не распространяется: следующее «Скачать» — снова книга. */
  audio?: boolean;
  /** Закрытый том отдаётся только сотруднику: качаем с токеном и сохраняем сами. */
  withToken?: boolean;
}

/** Прочитанный формат из localStorage — без записи ключа обратно и без падения в приватном режиме. */
function readRememberedFormat(): string | null {
  try {
    return localStorage.getItem(REMEMBERED_FORMAT);
  } catch {
    return null;
  }
}

/** Имя файла из Content-Disposition; без него — запасное. */
function filenameFrom(header: string | null, fallback: string): string {
  const star = header?.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) {
    try {
      return decodeURIComponent(star[1]);
    } catch {
      // битая кодировка — пробуем простое имя
    }
  }
  const plain = header?.match(/filename="?([^";]+)"?/i);
  return plain ? plain[1] : fallback;
}

export function DownloadMenu({
  href,
  label = 'Скачать',
  electronic = false,
  risHref,
  audio = false,
  withToken = false,
}: DownloadMenuProps) {
  const staff = useAuth((s) => canEdit(s.user));
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [loadingFormat, setLoadingFormat] = useState<string | null>(null);
  const [lastFormat, setLastFormat] = useState<string | null>(readRememberedFormat);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };

    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [open]);

  /* Кнопка стоит слева, поэтому список висит под её левым краем. В узком окне
     он упирается в правую границу — тогда привязка переворачивается на правый
     край кнопки. Замер идёт до отрисовки и правит класс на узле напрямую:
     состояние здесь дало бы лишний проход и скачок меню на глазах читателя. */
  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;

    const place = () => {
      el.classList.remove('download-menu__list--flipped');
      const box = el.getBoundingClientRect();
      if (box.right > window.innerWidth - 8) {
        el.classList.add('download-menu__list--flipped');
      }
    };

    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  const remember = (format: string) => {
    try {
      localStorage.setItem(REMEMBERED_FORMAT, format);
    } catch {
      // Приватный режим запрещает запись — не повод ломать скачивание.
    }
    setLastFormat(format);
    setOpen(false);
  };

  /** PDF готовится на сервере; закрытым работам также нужен заголовок Authorization. */
  const downloadPrepared = async (url: string, fallbackName: string, format: string) => {
    setFailed(false);
    setLoadingFormat(format);
    try {
      let token: string | null = null;
      if (withToken || format === PROOFREADING_FORMAT) {
        try {
          token = localStorage.getItem('token');
        } catch {
          // без токена сервер ответит отказом — это и покажем
        }
      }
      const response = await fetch(url, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!response.ok) throw new Error(String(response.status));
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = objectUrl;
      link.download = filenameFrom(response.headers.get('Content-Disposition'), fallbackName);
      document.body.appendChild(link);
      link.click();
      link.remove();
      // Часть браузеров начинает скачивание после возврата из click().
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch {
      setFailed(true);
    } finally {
      setLoadingFormat(null);
    }
  };

  const onItemClick = (event: React.MouseEvent, url: string, name: string, format: string) => {
    if (!withToken && format !== 'pdf') return;
    event.preventDefault();
    void downloadPrepared(url, name, format);
  };

  return (
    <div className="download-menu" ref={root}>
      <button
        ref={toggle}
        type="button"
        className="download-menu__toggle"
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={loadingFormat !== null}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
        <svg
          className="download-menu__caret"
          width="10"
          height="6"
          viewBox="0 0 10 6"
          aria-hidden="true"
          focusable="false"
        >
          <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <FeatureHint id="download" anchorRef={toggle} />
      {loadingFormat && (
        <span role="status" className="download-menu__progress">
          <span className="download-menu__spinner" aria-hidden="true" />
          {loadingFormat === 'pdf' ? 'Готовим PDF…' : 'Скачиваем…'}
        </span>
      )}

      {open && (
        <ul className="download-menu__list" role="menu" ref={list}>
          {FORMATS.filter((format) => !electronic || format.id !== 'md-printed-pages').map(
            (format) => {
              const isLast = format.id === lastFormat;
              return (
                <li key={format.id}>
                  <a
                    role="menuitem"
                    className={
                      isLast
                        ? 'download-menu__item download-menu__item--last-used'
                        : 'download-menu__item'
                    }
                    aria-current={isLast ? 'true' : undefined}
                    href={`${API_BASE_URL}${href}?format=${format.id}`}
                    download
                    onClick={(e) => {
                      onItemClick(
                        e,
                        `${API_BASE_URL}${href}?format=${format.id}`,
                        `book.${format.id === 'md-printed-pages' ? 'md' : format.id}`,
                        format.id,
                      );
                      remember(format.id);
                    }}
                  >
                    <span className="download-menu__name">{format.name}</span>
                    <span className="download-menu__hint">{format.hint}</span>
                  </a>
                </li>
              );
            },
          )}
          {staff && (
            <li>
              <button
                role="menuitem"
                type="button"
                className="download-menu__item"
                onClick={() => {
                  setOpen(false);
                  void downloadPrepared(
                    `${API_BASE_URL}${href}?format=${PROOFREADING_FORMAT}`,
                    'proofreading.zip',
                    PROOFREADING_FORMAT,
                  );
                }}
              >
                <span className="download-menu__name">Скачать текст с&nbsp;пометками вычитки</span>
              </button>
            </li>
          )}
          {risHref && (
            <li>
              <a
                role="menuitem"
                className="download-menu__item"
                href={`${API_BASE_URL}${risHref}`}
                download
                onClick={(event) => {
                  onItemClick(event, `${API_BASE_URL}${risHref}`, 'publication.ris', 'ris');
                  setOpen(false);
                }}
              >
                <span className="download-menu__name">RIS для Zotero</span>
                <span className="download-menu__hint">библиографическая запись</span>
              </a>
            </li>
          )}
          {audio && (
            <li>
              <a
                role="menuitem"
                className="download-menu__item"
                href={`${API_BASE_URL}${href}?format=m3u`}
                download
                onClick={(e) => {
                  onItemClick(e, `${API_BASE_URL}${href}?format=m3u`, 'playlist.m3u', 'm3u');
                  setOpen(false);
                }}
              >
                <span className="download-menu__name">Аудио — плейлист .m3u</span>
                <span className="download-menu__hint">для VLC и других плееров</span>
              </a>
            </li>
          )}
        </ul>
      )}
      {failed && (
        <p role="alert" className="download-menu__error">
          Не удалось скачать.
        </p>
      )}
    </div>
  );
}
