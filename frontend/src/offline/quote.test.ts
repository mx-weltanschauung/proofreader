/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initQuote } from './quote';

const base = 'https://lib.example.org/works/100-work/chapters/10-chapter';

function setup(url = base, electronic = false, pageLink = false) {
  document.body.innerHTML = `
    <div data-offline-quote data-quote-url="${url}" data-quote-electronic="${electronic}" data-quote-page="${pageLink}"
         data-quote-author="Автор" data-quote-work="${electronic ? 'Книга' : 'Глава'}"
         data-quote-section="Глава" data-quote-volume="Книга" data-quote-number="1">
      <section id="ch-10"><h1>Глава</h1>
        <div data-page="3"><a class="page-marker" data-internal="3" data-folio="1" id="p1">1</a>
        <p><span id="first">Начало</span><sup class="footnote-ref">17</sup>
        <span class="page-seam" id="p2" data-internal="4" data-folio="2" data-page="4"><a class="page-marker">2</a><span id="last">конец.</span></span></p></div>
      </section>
    </div><div class="reading-navigation-actions"></div>`;
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
  vi.stubGlobal('ClipboardItem', undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  initQuote(document);
  const a = document.querySelector('#first')!.firstChild!;
  const b = document.querySelector('#last')!.firstChild!;
  return {
    writeText,
    async copy(backwards = false, across = true, secondPage = false) {
      const selection = window.getSelection()!;
      if (backwards) selection.setBaseAndExtent(b, 6, a, 0);
      else if (secondPage) selection.setBaseAndExtent(b, 0, b, 6);
      else selection.setBaseAndExtent(a, 0, across ? b : a, 6);
      document.dispatchEvent(new Event('selectionchange'));
      document.querySelector<HTMLButtonElement>('[data-copy-offline-quote]')!.click();
      await Promise.resolve();
    },
  };
}

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  vi.unstubAllGlobals();
});

describe('offline quote', () => {
  it.each([false, true])(
    'uses printed endpoints, including reverse selection (%s)',
    async (reverse) => {
      const { copy, writeText } = setup();
      await copy(reverse);
      const copied = writeText.mock.calls[0][0];
      expect(copied).toContain('Начало [с. 2] конец.');
      expect(copied).toContain('Автор. Глава // Книга, т. 1, с. 1—2.');
      expect(copied).toContain(base + '#chapter-page-3');
      expect(copied).not.toMatch(/17|file:|[?&]rr=/);
    },
  );

  it('links to the first selected internal page and keeps the chapter title in both formats', async () => {
    const pageURL = 'https://lib.example.org/works/100-work/pages/';
    const { copy } = setup(pageURL + '3', false, true);
    class TestClipboardItem {
      constructor(readonly data: Record<string, Blob>) {}
    }
    const write = vi
      .fn<(items: TestClipboardItem[]) => Promise<void>>()
      .mockResolvedValue(undefined);
    vi.stubGlobal('ClipboardItem', TestClipboardItem);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } });
    await copy(false, false, true);
    const { data } = write.mock.calls[0][0][0];
    const read = (blob: Blob) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsText(blob);
      });
    const markdown = await read(data['text/plain']);
    const html = await read(data['text/html']);
    expect(markdown).toContain(`Автор. Глава // Книга, т. 1, с. 2.\n${pageURL}4`);
    expect(html).toContain(
      `Автор. Глава // Книга, т. 1, с. 2.<br><a href="${pageURL}4">${pageURL}4</a>`,
    );
  });

  it('uses the electronic section title without a folio', async () => {
    const { copy, writeText } = setup(base, true);
    await copy(false, false);
    expect(writeText.mock.calls[0][0]).toContain('Автор. Книга. Глава.');
    expect(writeText.mock.calls[0][0]).not.toMatch(/с\. 1|полоса/);
  });

  it.each(['', 'file:///somewhere', 'https://lib.example.org/works/100?rr=private'])(
    'leaves only the bibliography when there is no safe public address (%s)',
    async (url) => {
      const { copy, writeText } = setup(url);
      await copy(false, false);
      expect(writeText).toHaveBeenCalledWith('> Начало\n\nАвтор. Глава // Книга, т. 1, с. 1.\n');
    },
  );

  it('makes the citation selectable after a clipboard refusal', async () => {
    const { copy, writeText } = setup();
    writeText.mockRejectedValueOnce(new Error('Permission denied'));
    await copy();
    const fallback = document.querySelector('textarea')!;
    expect(fallback.readOnly).toBe(true);
    expect(fallback.value).toContain(base);
    expect(fallback.selectionEnd).toBe(fallback.value.length);
  });
});
