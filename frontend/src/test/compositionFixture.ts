import type { Composition } from '../services/compositions';

export const card: Composition = {
  id: 1,
  title: 'Доклад о печати',
  date_text: '1923-06-20',
  authors: [{ id: 2, name: 'А. Перов' }],
  publication_count: 3,
  publications: ['Rede', 'Доклад', 'Из журнала'].map((title, i) => ({
    publication: {
      id: 127 + i,
      work_id: 3,
      title,
      work_title: 'Сборник',
      authors: [],
      start_page: 'II',
      end_page: 'IV',
      path: `/works/3/chapters/${127 + i}`,
    },
    language: i === 0 ? 'de' : 'ru',
    kind: i === 0 ? 'original_language' : 'translation',
    extent: i === 2 ? 'abridged' : 'unknown',
    translator: '',
  })),
};
