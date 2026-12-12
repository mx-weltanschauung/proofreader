import { describe, expect, it } from 'vitest';
import { parseChapterAddress } from './chapterAddress';

const origin = 'https://reader.example.test';

describe('parseChapterAddress', () => {
  it.each([
    '/works/10/chapters/20',
    'works/10-a/chapters/20-b',
    `${origin}/works/10-a/chapters/20-b/?from=3#page-3`,
  ])('принимает адрес главы %s', (value) => {
    expect(parseChapterAddress(value, origin)).toEqual({ workId: 10, chapterId: 20 });
  });

  it.each([
    '',
    'https://other.example.test/works/10/chapters/20',
    '//other.example.test/works/10/chapters/20',
    '/works/10/pages/20',
    '/works/0/chapters/20',
    '/works/10/chapters/0',
    '/works/9007199254740992/chapters/20',
    '/works/10/chapters/9007199254740992',
    'blob:https://reader.example.test/works/10/chapters/20',
  ])('отклоняет %s', (value) => {
    expect(parseChapterAddress(value, origin)).toBeNull();
  });
});
