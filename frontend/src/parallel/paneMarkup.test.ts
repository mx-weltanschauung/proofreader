import { expect, it } from 'vitest';
import { preparePane } from './paneMarkup';

it('isolates IDs and links between the chapter and its notes', () => {
  const response = {
    pages: [
      {
        page_number: 1,
        blank: false,
        html: '<p aria-describedby="ref help"><a id="ref" href="#fn">1</a><a href="/works/2/pages/1#ref">page</a></p>',
      },
    ],
    footnotes_html: '<ol><li id="fn"><span id="help">Note</span><a href="#ref">Back</a></li></ol>',
  };
  const left = preparePane(response, { id: 2, page_offset: 0 }, 'left');
  const right = preparePane(response, { id: 2, page_offset: 0 }, 'right');
  expect(left.pages[0].html).toContain('aria-describedby="left-ref left-help"');
  expect(left.pages[0].html).toContain('href="#left-fn"');
  expect(left.pages[0].html).toContain('href="/works/2/pages/1#ref"');
  expect(left.footnotesHtml).toContain('href="#left-ref"');
  expect(right.footnotesHtml).toContain('id="right-fn"');
});
