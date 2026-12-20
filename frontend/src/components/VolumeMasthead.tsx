import { useTranslation } from 'react-i18next';
import { useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { Chapter, PageMapEntry, Work } from '../types';
import type { LastRead } from '../hooks/useReadingProgress';
import { volumeCoordinates } from '../utils/volumeCoordinates';
import { worksLevel } from '../utils/volumeOutline';
import { ReadLaterButton } from './ReadLaterButton';
import { DownloadMenu } from './DownloadMenu';
import { ClosedBadge } from './ClosedBadge';
import { ShareButton } from './ShareButton';
import { FeatureHint } from './FeatureHint';
import { chapterPath, journalPath, pagePath, workPath } from '../utils/paths';
import { workImageCaption } from '../utils/workSources';
import './VolumeMasthead.css';

interface Props {
  work: Work;
  chapters: Chapter[];
  pages: PageMapEntry[];
  lastRead: LastRead | null;
  /** Есть звук — пункт .m3u в меню выгрузки. */
  hasAudio?: boolean;
}

export const VolumeMasthead: React.FC<Props> = ({
  work,
  chapters,
  pages,
  lastRead,
  hasAudio = false,
}) => {
  const { t } = useTranslation('reader');
  const { t: translateCommon } = useTranslation();
  // Работы считаются по уровню работ тома, а не по длине массива верхних глав:
  // в томе, где верхний уровень — одна обёртка на весь том, «1 работа» было бы
  // неправдой. Правило не зависит от того, на какой глубине читатель сейчас
  // смотрит содержание: шапка описывает том, а не вид.
  const works = useMemo(() => worksLevel(chapters), [chapters]);

  const firstChapter = chapters[0];
  const startHref = firstChapter
    ? chapterPath(work, firstChapter)
    : pagePath(work, pages[0]?.page_number ?? 1);

  const resume = lastRead && lastRead.workId === work.id ? lastRead : null;
  const children = work.children ?? [];
  // В названии собрания номер издания может быть указан после запятой.
  const editionNumber = work.edition_title?.match(/(?:^|,\s*)(\d+[-‑]е\s+изд\.)\s*$/u)?.[1];
  const editionDetails =
    !work.journal_issue && work.edition_id != null
      ? [volumeCoordinates(work, translateCommon), editionNumber, work.publication_year]
          .filter(Boolean)
          .join(' · ')
      : '';
  const byline =
    work.edition_id == null &&
    !work.parent_work_id &&
    !work.journal_issue &&
    (!work.role || work.role === 'volume')
      ? work.author?.trim()
      : '';

  // «Читать с начала» не нуждается в карте страниц — адрес считается из
  // первой главы, а на страницу №1 ссылка работает и без карты. Кнопки не
  // должны пропадать, когда карта ещё грузится или вовсе не загрузилась:
  // это единственное главное действие крышки. Строка с числами карту
  // показывает буквально, поэтому ей нужна именно она.
  const canStartReading = chapters.length > 0 || pages.length > 0;
  const frontRef = useRef<HTMLParagraphElement>(null);

  return (
    <header className="vol-masthead">
      {work.journal_issue && (
        <p className="vol-masthead-eyebrow">
          {t('volume.journals')}{' '}
          <Link to={journalPath({ slug: work.journal_issue.journal_slug })}>
            {work.journal_issue.journal_title}
          </Link>{' '}
          · {work.journal_issue.year}
        </p>
      )}

      <h1 className="vol-masthead-title">
        {work.title}
        {!!work.closed_by && <ClosedBadge />}
      </h1>

      {byline && <p className="vol-masthead-byline">{byline}</p>}
      {work.electronic && <p className="vol-masthead-figures">{t('volume.electronic')}</p>}
      {editionDetails && <p className="vol-masthead-figures">{editionDetails}</p>}

      {work.description?.trim() && (
        // Текстом, не HTML: описание — свободный ввод редактора, а не
        // разметка. Переносы строк сохраняются CSS (white-space), а не
        // вставкой <br /> — тогда textContent совпадает с тем, что редактор
        // напечатал в форме.
        <p className="vol-masthead-description">{work.description}</p>
      )}

      <section className="vol-masthead-sources" aria-label={t('volume.sourcesLabel')}>
        <h2>{t('volume.sources')}</h2>
        {work.sources ? (
          <dl>
            <div>
              <dt>{t('volume.sourceText')}</dt>
              <dd>{work.sources.text || t('volume.sourceUnknown')}</dd>
            </div>
            {!work.electronic && (
              <div>
                <dt>{t('volume.sourceImages')}</dt>
                <dd>{workImageCaption(work.sources.image_kind, t)}</dd>
              </div>
            )}
            <div>
              <dt>{t('volume.sourceProofreading')}</dt>
              <dd>{work.sources.proofreading || t('volume.sourceProofreadingUnknown')}</dd>
            </div>
          </dl>
        ) : (
          <p>{t('volume.sourcesUnknown')}</p>
        )}
      </section>

      {pages.length > 0 && (
        <p className="vol-masthead-figures">
          {work.electronic ? (
            t('chapter.sections', { count: pages.length })
          ) : (
            <>
              {t('common:edition.worksCount', { count: works.length })} ·{' '}
              {t('common:edition.pageCount', { count: pages.length })}
            </>
          )}
        </p>
      )}

      <div className="vol-masthead-actions">
        {canStartReading && (
          <>
            <Link to={startHref} className="vol-masthead-start">
              {t('volume.start')}
            </Link>
            {resume && (
              <Link
                // Слаг главы «Продолжить» не хранится в localStorage (см.
                // LastRead) — числовой сегмент здесь законен, а не запасной
                // вариант.
                to={chapterPath(work, { id: resume.chapterId })}
                className="vol-masthead-resume"
              >
                {!work.electronic && resume.pageNumber !== null
                  ? t('volume.resumeAt', { title: resume.chapterTitle, page: resume.pageNumber })
                  : t('volume.resume', { title: resume.chapterTitle })}
              </Link>
            )}
            <DownloadMenu
              href={`/api/works/${work.id}/download`}
              electronic={work.electronic}
              audio={hasAudio}
              risHref={
                !work.journal_issue &&
                !work.parent_work_id &&
                (work.role === 'volume' || !work.role)
                  ? `/api/works/${work.id}/ris`
                  : undefined
              }
              withToken={!!work.closed_by}
            />
            {/* Подпись — та же, что во вкладке (WorkDetail, useDocumentTitle):
              название вперёд, автор следом. */}
            <ShareButton
              title={[work.title, work.author].filter(Boolean).join(' — ')}
              path={workPath(work)}
              className="vol-masthead-share"
            />
          </>
        )}
        <ReadLaterButton target={{ kind: 'work', id: work.id }} title={work.title} />
      </div>

      {children.length > 0 && (
        <>
          <p className="vol-masthead-front" ref={frontRef}>
            {t('volume.frontMatter')}{' '}
            {children.map((child, i) => (
              <span key={child.id}>
                {i > 0 && ' · '}
                <Link to={workPath(child)}>{child.title}</Link>
              </span>
            ))}
          </p>
          <FeatureHint id="front-matter" anchorRef={frontRef} />
        </>
      )}
    </header>
  );
};
