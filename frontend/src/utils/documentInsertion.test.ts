import { describe, expect, it } from 'vitest';
import { citationMarkdown } from './citation';
import { blockInsertion, parseBookQuote, sourceQuote } from './documentInsertion';

describe('цитата из Читальни', () => {
  it('разбирает буфер кнопки и сохраняет адрес с обеими границами', () => {
    const href = '/works/1/chapters/2?quote=начало&to=конец&to_page=3#chapter-page-2';
    const pasted = citationMarkdown('Начало\nКонец', 'Подпись', window.location.origin + href);
    expect(parseBookQuote(pasted)).toMatchObject({
      quote: 'Начало\n\nКонец',
      signature: 'Подпись',
      source: { workId: 1, chapterId: 2, pageNumber: 2, endPage: 3 },
    });
  });

  it('оставляет знаки цитаты буквальными и разделяет блоки', () => {
    const quote = sourceQuote(
      '<cut id="7">\n1. Буквальный текст',
      '[Том]',
      '/works/1/pages/2?quote=a&to=b',
    );
    expect(quote).toBe(
      '> \\<cut id="7"\\>\n> 1\\. Буквальный текст\n\n[\\[Том\\]](/works/1/pages/2?quote=a&amp;to=b)',
    );
    expect(blockInsertion('выделение конец', 9, quote)).toBe('\n\n' + quote + '\n\n');
  });
});
