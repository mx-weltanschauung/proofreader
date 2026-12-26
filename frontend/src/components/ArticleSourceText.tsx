import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { sourceArticleText, type ArticleExcerpt } from '../utils/documentInsertion';

export function ArticleSourceText({
  html,
  title,
  onExcerpt,
}: {
  html: string;
  title: string;
  onExcerpt: (excerpt?: ArticleExcerpt) => void;
}) {
  const { t } = useTranslation('articles');
  const root = useRef<HTMLDivElement>(null);
  const { paragraphs, sections } = useMemo(() => sourceArticleText(html, title), [html, title]);

  function readSelection() {
    const selection = window.getSelection();
    const paragraph = selection?.anchorNode?.parentElement?.closest<HTMLParagraphElement>(
      'p[data-source-paragraph]',
    );
    if (!paragraph || !selection?.focusNode || !root.current?.contains(paragraph)) return;
    if (!paragraph.contains(selection.focusNode)) {
      onExcerpt(undefined);
      return;
    }
    const text = selection.toString().trim();
    onExcerpt(
      text
        ? { text, section: paragraphs[Number(paragraph.dataset.sourceParagraph)].section }
        : undefined,
    );
  }

  return (
    <div
      className="source-article-text"
      ref={root}
      onMouseUp={readSelection}
      onKeyUp={readSelection}
      onTouchEnd={readSelection}
    >
      {paragraphs.map(({ text, section }, index) => (
        <div key={index}>
          {section && paragraphs[index - 1]?.section !== section && (
            <h3>{sections.find(({ id }) => id === section)?.title}</h3>
          )}
          <p data-source-paragraph={index} tabIndex={0}>
            {text}
          </p>
          <button type="button" onClick={() => onExcerpt({ text, section })}>
            {t('source.quoteParagraph')}
          </button>
        </div>
      ))}
    </div>
  );
}
