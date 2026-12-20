import { useTranslation } from 'react-i18next';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { HeaderActionsContext } from '../contexts/headerActionsContext';
import { writeSiteHeaderHeight } from '../hooks/useSiteHeaderHeight';
import type { ShelfEdition } from '../types';
import { shownVolumeNumber } from '../utils/shownVolume';
import { PrintedPageLookup } from './PrintedPageLookup';
import './HomeHeaderActions.css';

export function HomeHeaderActions({ shelves }: { shelves: ShelfEdition[] }) {
  const { t } = useTranslation();
  const host = useContext(HeaderActionsContext);
  const [lookupOpen, setLookupOpen] = useState(false);
  const lookup = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const hasPrintedLookup = shelves.some(
    ({ edition, volumes }) =>
      edition.volume_numbering !== 'order' &&
      volumes.some((volume) => shownVolumeNumber(volume) !== undefined),
  );

  useLayoutEffect(() => {
    // Ссылка с якорем прокручивает к полке сразу после загрузки. К этому
    // моменту ResizeObserver ещё может не учесть появившуюся строку.
    const header = host?.closest('header');
    if (header) writeSiteHeaderHeight(header.offsetHeight);
  }, [host, hasPrintedLookup]);

  useEffect(() => {
    if (!lookupOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (!lookup.current?.contains(event.target as Node)) setLookupOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [lookupOpen]);

  if (!host) return null;

  return createPortal(
    <div className="home-header-actions">
      <div className="home-header-actions-row">
        {hasPrintedLookup && (
          <div
            ref={lookup}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && lookupOpen) {
                setLookupOpen(false);
                trigger.current?.focus();
              }
            }}
          >
            <button
              type="button"
              ref={trigger}
              className="btn btn-secondary btn-sm home-lookup-toggle"
              aria-expanded={lookupOpen}
              aria-controls="home-printed-lookup"
              onClick={() => setLookupOpen((open) => !open)}
            >
              {t('home.printedLookup')}
            </button>
            <div className="home-lookup-panel" id="home-printed-lookup" hidden={!lookupOpen}>
              <PrintedPageLookup shelves={shelves} />
            </div>
          </div>
        )}
        <Link to="/proofread/one" className="btn btn-secondary btn-sm">
          {t('home.proofreadOne')}
        </Link>
      </div>
    </div>,
    host,
  );
}
