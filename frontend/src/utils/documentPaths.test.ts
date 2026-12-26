import { describe, expect, it } from 'vitest';
import {
  documentPath,
  documentEditPath,
  parseDocumentPath,
  articleLinkDescription,
} from './documentPaths';

describe('адрес разбора', () => {
  it('у сотруднического короткий', () => {
    expect(documentPath({ slug: 'o-gosudarstve', author_nickname: '' })).toBe(
      '/documents/o-gosudarstve',
    );
  });

  it('у читательского несёт подпись', () => {
    expect(documentPath({ slug: 'chto-delat', author_nickname: 'chitatel' })).toBe(
      '/documents/chitatel/chto-delat',
    );
  });

  it('правка идёт тем же адресом с хвостом', () => {
    expect(documentEditPath({ slug: 'chto-delat', author_nickname: 'chitatel' })).toBe(
      '/documents/chitatel/chto-delat/edit',
    );
  });
});

describe('адрес опубликованной статьи', () => {
  it('разбирает короткий адрес и ник, версию и якорь в полном адресе', () => {
    expect(parseDocumentPath('/documents/test?edition=published')).toMatchObject({ slug: 'test' });
    expect(
      parseDocumentPath(
        window.location.origin +
          '/documents/%D0%A7%D1%82%D0%B5%D1%86/test?revision=7#section-%D0%A2%D0%B5%D0%BC%D0%B0',
      ),
    ).toEqual({ nickname: 'Чтец', slug: 'test', revision: 7, headingId: 'section-Тема' });
  });

  it.each([
    '#section-Раздел',
    '/documents',
    '/documents/new',
    '/documents/review',
    '/documents/test/edit',
    '/documents/чтец/test/edit',
    '/documents/test/view',
    '/documents/test?edition=draft',
    '/documents/test?from=1&to=2',
    '/documents/test?revision=-3',
    '/api/documents/test',
    '/shared/article#key=fixture',
    'https://example.test/documents/test',
    '/documents/чтец%2Fдругой/test',
  ])('исключает %s', (href) => {
    expect(parseDocumentPath(href)).toBeUndefined();
  });

  it('отличает статьи с одним слагом по нику', () => {
    const current = { slug: 'test', nickname: 'Чтец' };
    expect(
      articleLinkDescription('/documents/Чтец/test?edition=published#section-Раздел', current),
    ).toBe(false);
    expect(articleLinkDescription('/documents/test?revision=1', current)).toBe(true);
    expect(articleLinkDescription('/documents/Другой/test', current)).toBe(true);
  });
});
