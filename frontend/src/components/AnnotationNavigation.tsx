import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { AnnotationNavigation } from '../hooks/useAnnotationNavigation';
import { annotationPreview, type AnnotationEntry } from '../utils/annotationNavigation';
import './AnnotationNavigation.css';

export function AnnotationLabel({
  navigation,
  entry,
}: {
  navigation?: AnnotationNavigation;
  entry: AnnotationEntry;
}) {
  const { t } = useTranslation();
  if (navigation?.selected !== entry.key) return null;
  const index = navigation.items.findIndex((item) => item.key === entry.key);
  return (
    <div className="annotation-card-label">
      {t(`annotationNav.${entry.kind}`)} ·{' '}
      {t('annotationNav.position', { index: index + 1, total: navigation.items.length })}
      {entry.target === 'chapter' && <> · {t('annotationNav.chapter')}</>}
      {entry.target === 'document' && <> · {t('annotationNav.article')}</>}
    </div>
  );
}

export function AnnotationChooser({ navigation }: { navigation: AnnotationNavigation }) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const source = navigation.choiceSource;
  useLayoutEffect(() => {
    if (!source) return;
    const node = dialog.current;
    node?.showModal?.();
    return () => node?.close?.();
  }, [source]);
  if (!source) return null;
  return createPortal(
    <dialog
      ref={dialog}
      className="annotation-chooser"
      aria-label={t('annotationNav.choose')}
      onCancel={(event) => {
        event.preventDefault();
        navigation.closeChoices();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const rect = event.currentTarget.getBoundingClientRect();
          if (
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom
          )
            navigation.closeChoices();
        }
      }}
    >
      <div className="annotation-chooser-heading">{t('annotationNav.choose')}</div>
      {navigation.choices.map((item) => (
        <button
          key={item.key}
          type="button"
          className="btn btn-secondary"
          onClick={() => navigation.go(item.key, 'card', true)}
        >
          <span>
            {t(`annotationNav.${item.kind}`)} ·{' '}
            {t('annotationNav.position', {
              index: navigation.items.indexOf(item) + 1,
              total: navigation.items.length,
            })}
          </span>
          {item.body && (
            <span className="annotation-chooser-preview">{annotationPreview(item.body)}</span>
          )}
        </button>
      ))}
      <button type="button" className="btn btn-ghost" onClick={navigation.closeChoices}>
        {t('notes.editor.cancel')}
      </button>
    </dialog>,
    document.body,
  );
}
