import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { ReadingPreferencesProvider } from '../contexts/ReadingPreferencesContext';
import { card } from '../test/compositionFixture';
import type { Work } from '../types';
import { ReadingPane } from './ReadingPane';

afterEach(cleanup);

it('opens notes only inside the chosen pane and returns focus to their sign', async () => {
  const work = { id: 3 } as Work;
  const response = {
    pages: [
      {
        page_number: 1,
        blank: false,
        html: '<p>Text<a class="footnote-ref" id="ref" href="#fn">1</a></p>',
      },
    ],
    footnotes_html: '<ol><li id="fn">The note<a href="#ref">Back</a></li></ol>',
  };
  render(
    <ReadingPreferencesProvider>
      <MemoryRouter>
        <ReadingPane member={card.publications[0]} data={{ work, response }} />
        <ReadingPane member={card.publications[1]} data={{ work, response }} />
      </MemoryRouter>
    </ReadingPreferencesProvider>,
  );
  const regions = screen.getAllByRole('region');
  const sign = within(regions[1]).getByRole('link', { name: '1' });
  await userEvent.click(sign);
  expect(within(regions[1]).getByText('The note')).toBeVisible();
  expect(within(regions[0]).queryByText('The note')).toBeNull();
  await userEvent.click(within(regions[1]).getByRole('button', { name: 'Вернуться к тексту' }));
  expect(sign).toHaveFocus();
});
