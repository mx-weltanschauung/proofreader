import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import type { ScanBox } from '../services/api';

export function ProofreadScan({
  url,
  attempt = 0,
  number,
  box,
  refresh,
  refreshDisabled = false,
}: {
  url: string;
  attempt?: number;
  number: number;
  box?: ScanBox;
  refresh: () => void;
  refreshDisabled?: boolean;
}) {
  const { t, i18n } = useTranslation('chapterProofreading');
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent' });
  const [zoom, setZoom] = useState(100);
  const [ratio, setRatio] = useState<number>();
  const [failed, setFailed] = useState(false);
  const marker = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  useEffect(() => {
    marker.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [box, zoom]);
  return (
    <section className="proof-scan">
      <h2>{t('review.scan.heading', { number })}</h2>
      <div className="proof-tools">
        <button disabled={zoom === 100} onClick={() => setZoom(zoom - 50)}>
          {t('review.scan.zoomOut')}
        </button>
        <span>{percent.format(zoom / 100)}</span>
        <button disabled={zoom === 400} onClick={() => setZoom(zoom + 50)}>
          {t('review.scan.zoomIn')}
        </button>
      </div>
      {failed && (
        <p role="alert">
          {t('review.scan.failed')}{' '}
          <button disabled={refreshDisabled} onClick={refresh}>
            {t('review.scan.reload')}
          </button>
        </p>
      )}
      <div
        className="proof-scan-scroll"
        tabIndex={0}
        aria-label={t('review.scan.area')}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.pointerType === 'touch') return;
          const el = e.currentTarget;
          drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
          el.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (drag.current) {
            e.currentTarget.scrollLeft = drag.current.left + drag.current.x - e.clientX;
            e.currentTarget.scrollTop = drag.current.top + drag.current.y - e.clientY;
          }
        }}
        onLostPointerCapture={() => {
          drag.current = null;
        }}
      >
        <div
          className="proof-image"
          style={{
            width: ratio
              ? `min(${percent.format(zoom / 100)}, ${(75 * ratio * zoom) / 100}vh)`
              : zoom + '%',
          }}
        >
          <img
            key={attempt}
            src={url}
            alt={t('review.scan.alt', { number })}
            draggable={false}
            onError={() => setFailed(true)}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalHeight) setRatio(img.naturalWidth / img.naturalHeight);
              setFailed(false);
              marker.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
            }}
          />
          {box && (
            <span
              ref={marker}
              aria-label={t('review.scan.finding')}
              className="proof-marker"
              style={{
                left: box[0] * 100 + '%',
                top: box[1] * 100 + '%',
                width: box[2] * 100 + '%',
                height: box[3] * 100 + '%',
              }}
            />
          )}
        </div>
      </div>
    </section>
  );
}
