import { describe, expect, it } from 'vitest';
import { buildAlignment, project } from './alignment';
import { proposeAlignment } from './proposeAlignment';
import { indexPane } from './textIndex';

function text(...paragraphs: string[]) {
  const root = document.createElement('article');
  for (const [i, paragraph] of paragraphs.entries()) {
    const page = document.createElement('div');
    page.dataset.page = String(i + 1);
    const p = document.createElement('p');
    p.textContent = paragraph;
    page.append(p);
    root.append(page);
  }
  return indexPane(root);
}

describe('proposeAlignment', () => {
  it('finds a match inside a joined paragraph and keeps the selected common boundaries', () => {
    const first = 'Die Bibliothek hat ein neues Archiv eröffnet. Die Sammlung ist öffentlich.';
    const second =
      'Der Katalog enthält Fotografien aus der ganzen Region. Auch Karten sind verfügbar.';
    const a = text(
      'Titel der Ausgabe',
      first + ' ' + second,
      'Eine Ausstellung folgt im Herbst.',
      'Quelle',
    );
    const b = text('Vorrede', first, second, 'Eine Ausstellung folgt im Herbst.', 'Anhang');
    const start = { a: a.blocks[1].start, b: b.blocks[1].start };
    const end = { a: a.blocks[3].start - 1, b: b.blocks[4].start - 1 };
    const draft = proposeAlignment(a, b, { start, end, points: [], gaps: [] });
    expect(draft).toMatchObject({ start, end });
    expect(draft?.points).toContainEqual({ a: start.a + first.length + 1, b: b.blocks[2].start });
    const map = buildAlignment(a.length, b.length, draft!);
    expect(project(map, 'a', a.length, 1)).toEqual({ at: end.b, state: 'outside' });
    expect(project(map, 'b', 0, -1)).toEqual({ at: start.a, state: 'outside' });
  });

  it('proposes a one-sided omission and keeps an existing point unchanged', () => {
    const paragraphs = [
      'Im Archiv begann am Freitag die Katalogisierung der italienischen Keramik.',
      'Das Museum öffnete die Ausstellung der Mosaiken am Samstag.',
      'Die Bibliothek digitalisierte historische Fotografien für den Katalog.',
      'Die Besucher konnten Manuskripte aus verschiedenen Bibliotheken sehen.',
    ];
    const insertion =
      'Meteorologisch gesehen folgten heftige Gewitter und Rekordtemperaturen. Der Wetterbericht kündigte dann Hagelschauer und Sturm an.';
    const a = text(paragraphs[0], paragraphs[1], insertion, paragraphs[2], paragraphs[3]);
    const b = text(...paragraphs);
    const point = { a: a.blocks[1].start, b: b.blocks[1].start };
    const draft = proposeAlignment(a, b, { points: [point], gaps: [] });
    expect(draft?.points).toContainEqual(point);
    const gap = {
      from: { a: a.blocks[2].start, b: b.blocks[2].start },
      to: { a: a.blocks[3].start, b: b.blocks[2].start },
    };
    expect(draft?.gaps).toContainEqual(gap);
    const map = buildAlignment(a.length, b.length, draft!);
    expect(project(map, 'a', gap.from.a + 10, 1)).toEqual({ at: gap.from.b, state: 'gap' });
    expect(project(map, 'b', gap.from.b, 1)).toEqual({ at: gap.to.a, state: 'gap' });
  });
});
