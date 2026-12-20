import { Trans, useTranslation } from 'react-i18next';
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
  const { t, i18n } = useTranslation('help');
  const locale = i18n.language;
  const number = new Intl.NumberFormat(locale);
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
          label: archive.without_search ? t('archive.withSearch') : t('archive.file'),
          button: archive.without_search ? t('archive.downloadWithSearch') : t('archive.download'),
          variant: '',
        },
        ...(archive.without_search
          ? [
              {
                file: archive.without_search,
                label: t('archive.withoutSearch'),
                button: t('archive.downloadWithoutSearch'),
                variant: '?variant=without-search',
              },
            ]
          : []),
      ]
    : [];

  return (
    <section>
      <h2 id="offline">{t('archive.heading')}</h2>
      <p>{t('archive.intro')}</p>
      {archive && (
        <>
          <p className="help-archive-get">
            {files.map(({ file, button, variant }) => (
              <a
                key={file.file}
                className={variant ? 'btn btn-secondary' : 'btn btn-primary'}
                href={`${API_BASE_URL}/api/static-archive/download${variant}`}
              >
                {t('archive.downloadSize', {
                  button,
                  size: t('archive.size', { value: number.format(archiveSize(file.size)) }),
                })}
              </a>
            ))}
          </p>
          <p>
            {t('archive.build', {
              date: archiveDate(archive.date, locale),
              works: number.format(archive.works),
            })}
          </p>
          {archive.without_search && <p>{t('archive.compact')}</p>}
        </>
      )}
      {state.kind === 'absent' && <p>{t('archive.absent')}</p>}
      <p>
        <Trans
          t={t}
          i18nKey="archive.open"
          components={{ strong: <strong />, file: <code />, guide: <code /> }}
        />
      </p>
      {children}
      <p>{t('archive.mirror')}</p>
      {files.length > 0 && (
        <details>
          <summary>{t('archive.links')}</summary>
          {files.map(({ file, label }) => (
            <div key={file.file}>
              {files.length > 1 && <h3>{label}</h3>}
              <p className="help-archive-long">
                <Trans
                  t={t}
                  i18nKey="archive.checksum"
                  components={{ value: <code /> }}
                  values={{ checksum: file.sha256 }}
                />{' '}
                <CopyMcpUrl url={file.sha256} done={t('archive.checksumDone')} />
              </p>
              <p className="help-archive-long">
                <Trans
                  t={t}
                  i18nKey="archive.url"
                  components={{ command: <code />, value: <code /> }}
                  values={{ url: file.url }}
                />
              </p>
            </div>
          ))}
        </details>
      )}
      <p>{t('archive.updates')}</p>
    </section>
  );
}
