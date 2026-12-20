import { useTranslation } from 'react-i18next';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { bindNoteScanButton } from '../hooks/noteScanButtons';
import { useAuth } from '../hooks/useAuth';
import { pagesApi, worksApi } from '../services/api';
import { printedFolio, type FolioSource } from '../utils/folio';
import { getPreviewUrl } from '../utils/url';
import { ScanViewer } from './ScanViewer';
import './NoteScans.css';

export type NoteScanWork = { id: number } & Partial<FolioSource>;

interface NoteScansProps {
  containerRef: RefObject<HTMLElement>;
  work: NoteScanWork;
  /** HTML или массив полос, от которых зависит разметка примечаний. */
  revision: string | readonly unknown[];
}

type ScanScope = Pick<NoteScansProps, 'revision'> & {
  workId: number;
  viewer: string | null;
};

type OpenNoteScan = {
  scope: ScanScope;
  targets: number[];
  trigger: HTMLElement;
};

export function NoteScans({ containerRef, work, revision }: NoteScansProps) {
  const [selected, setSelected] = useState<OpenNoteScan | null>(null);
  const workId = work.id;
  const viewer = useAuth(({ user }) => (user ? `${user.id}:${user.role}` : null));
  // При смене текста или прав прежняя привязка сразу перестаёт открывать скан.
  const scope = useMemo(() => ({ workId, revision, viewer }), [workId, revision, viewer]);

  useEffect(() => {
    const { workId } = scope;
    const container = containerRef.current;
    if (!container || workId <= 0) return;
    const notes = Array.from(
      container.querySelectorAll<HTMLElement>('.fn-item--endnote[id]'),
    ).flatMap((note) => {
      const match = /^fn:((-?\d+)-\d+)$/.exec(note.id);
      return match ? [{ note, key: match[1], page: Number(match[2]) }] : [];
    });
    if (notes.length === 0) return;

    const from = Math.min(...notes.map(({ page }) => page));
    const to = Math.max(...notes.map(({ page }) => page));
    const request = new AbortController();
    const unbind: Array<() => void> = [];

    worksApi
      .noteScans(workId, from, to, request.signal)
      .then(({ data }) => {
        if (request.signal.aborted) return;
        for (const { note, key } of notes) {
          const targets = data[key];
          if (!targets?.length) continue;
          unbind.push(
            bindNoteScanButton(note, (trigger) => setSelected({ scope, targets, trigger })),
          );
        }
      })
      .catch(() => {
        // Текст примечаний уже доступен. Недоступные действия скрыты.
      });

    return () => {
      request.abort();
      unbind.forEach((remove) => remove());
    };
  }, [containerRef, scope]);

  return selected?.scope === scope ? (
    <NoteScanDialog selected={selected} work={work} onClose={() => setSelected(null)} />
  ) : null;
}

function NoteScanDialog({
  selected,
  work,
  onClose,
}: {
  selected: OpenNoteScan;
  work: NoteScanWork;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const [index, setIndex] = useState(0);
  const { targets, trigger } = selected;
  const { id: workId, page_offset, numbering_style } = work;
  const pageNumber = targets[index];
  const folio =
    page_offset == null ? null : printedFolio(pageNumber, { page_offset, numbering_style });

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [trigger]);

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-label={t('scan.note')}
      className="note-scan-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') event.stopPropagation();
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <header className="note-scan-toolbar">
        <strong>{t('scan.note')}</strong>
        <button ref={closeRef} type="button" className="btn btn-secondary" onClick={onClose}>
          {t('action.close')}
        </button>
      </header>
      {targets.length > 1 && (
        <div className="note-scan-nav">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={index === 0}
            onClick={() => setIndex(index - 1)}
          >
            {t('scan.previous')}
          </button>
          <span aria-live="polite">
            {t('scan.place', { index: index + 1, total: targets.length })}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={index === targets.length - 1}
            onClick={() => setIndex(index + 1)}
          >
            {t('scan.next')}
          </button>
        </div>
      )}
      <div className="note-scan-image">
        <NoteScanImage
          key={index}
          workId={workId}
          pageNumber={pageNumber}
          alt={folio ? t('scan.noteAt', { page: folio }) : t('scan.note')}
        />
      </div>
    </dialog>,
    document.body,
  );
}

function NoteScanImage({
  workId,
  pageNumber,
  alt,
}: {
  workId: number;
  pageNumber: number;
  alt: string;
}) {
  const { t } = useTranslation();
  const [src, setSrc] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    pagesApi
      .getByNumber(workId, pageNumber)
      .then(({ data: page }) => {
        if (active) {
          setSrc(
            page.scan_restricted ? null : page.preview_url || getPreviewUrl(page.preview_path),
          );
        }
      })
      .catch(() => {
        if (active) setSrc(null);
      });
    return () => {
      active = false;
    };
  }, [workId, pageNumber]);

  if (src === undefined) return <p role="status">{t('scan.loading')}</p>;
  if (src === null) return <p role="alert">{t('scan.unavailable')}</p>;
  return <ScanViewer src={src} alt={alt} inDialog onImageError={() => setSrc(null)} />;
}
