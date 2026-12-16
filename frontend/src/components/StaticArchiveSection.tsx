import { useEffect, useState, type ReactNode } from 'react';
import { API_BASE_URL, staticArchiveApi } from '../services/api';
import type { StaticArchive } from '../types';
import { archiveDate, archiveSize } from '../utils/staticArchive';
import { CopyMcpUrl } from './CopyMcpUrl';

type State = { kind: 'loading' } | { kind: 'ready'; archive: StaticArchive } | { kind: 'absent' };

/**
 * Раздел справки /help#offline: варианты архива читальни
 * (scripts/static-publish.sh). Сведения — из /api/static-archive. Без архива
 * раздел не прячется, а говорит, что архив пересобирается: на него ведёт
 * ссылка из подвала.
 */
export function StaticArchiveSection({ children }: { children?: ReactNode }) {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    let alive = true;
    staticArchiveApi.get().then(
      (r) => {
        if (alive) setState({ kind: 'ready', archive: r.data });
      },
      () => {
        if (alive) setState({ kind: 'absent' });
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  const archive = state.kind === 'ready' ? state.archive : null;

  const files = archive
    ? [
        {
          file: archive,
          label: archive.without_search ? 'С поиском' : 'Архив',
          button: archive.without_search ? 'Скачать с поиском' : 'Скачать архив',
          variant: '',
        },
        ...(archive.without_search
          ? [
              {
                file: archive.without_search,
                label: 'Без поиска',
                button: 'Скачать без поиска',
                variant: '?variant=without-search',
              },
            ]
          : []),
      ]
    : [];

  return (
    <section>
      <h2 id="offline">Читальня с диска</h2>
      <p>
        Собрания, тома с примечаниями, журналы и подборки можно скачать одним архивом и читать без
        интернета. Сканы доступны на сайте.
      </p>
      {archive && (
        <>
          <p className="help-archive-get">
            {files.map(({ file, button, variant }) => (
              <a
                key={file.file}
                className={variant ? 'btn btn-secondary' : 'btn btn-primary'}
                href={`${API_BASE_URL}/api/static-archive/download${variant}`}
              >
                {button} — {archiveSize(file.size)}
              </a>
            ))}
          </p>
          <p>
            Сборка от {archiveDate(archive.date)} Работ в каталоге — {archive.works}.
          </p>
          {archive.without_search && (
            <p>
              В компактном архиве доступны оглавления, сноски и переходы по номерам страниц. Для
              поиска по заглавиям и тексту скачайте архив с поиском.
            </p>
          )}
        </>
      )}
      {state.kind === 'absent' && <p>Архив сейчас пересобирается — загляните позже.</p>}
      <p>
        <strong>Как открыть.</strong> Распакуйте архив и дважды щёлкните <code>index.html</code>.
        Справка о чтении лежит в файле <code>PROCHTI.txt</code> внутри архива.
      </p>
      {children}
      <p>
        Папку читальни можно выложить зеркалом на любой хостинг как есть: все ссылки в ней
        относительные.
      </p>
      {files.length > 0 && (
        <details>
          <summary>Прямые адреса и контрольные суммы</summary>
          {files.map(({ file, label }) => (
            <div key={file.file}>
              {files.length > 1 && <h3>{label}</h3>}
              <p className="help-archive-long">
                Контрольная сумма SHA-256 — <code>{file.sha256}</code>{' '}
                <CopyMcpUrl url={file.sha256} done="Сумма скопирована" />
              </p>
              <p className="help-archive-long">
                Адрес для <code>wget</code> и менеджеров загрузок — <code>{file.url}</code>
              </p>
            </div>
          ))}
        </details>
      )}
      <p>
        Архив пересобирается по мере того, как в читальне появляются новые тома; дата сборки стоит в
        имени файла.
      </p>
    </section>
  );
}
