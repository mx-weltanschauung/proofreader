import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { documentLinksApi } from '../services/api';
import type { CreatedDocumentLink } from '../services/documentLinks';
import { DocumentShare } from './DocumentShare';

vi.mock('../services/api', () => ({
  documentLinksApi: { list: vi.fn(), create: vi.fn(), revoke: vi.fn() },
}));

const article = {
  id: 1,
  title: 'Draft',
  slug: 'draft',
  author_nickname: '',
  published_at: null,
  draft_revision: 0,
};
const replacement: CreatedDocumentLink = {
  id: 4,
  edition: 'draft',
  expires_at: '2027-01-03T00:00:00Z',
  key: 'local-fixture',
};
const active = { ...replacement, id: 3 };
const getSession = async () => 'same-session';

describe('DocumentShare', () => {
  beforeEach(() => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.setAttribute('open', '');
      },
    });
    vi.mocked(documentLinksApi.list).mockResolvedValue({ data: [active] } as never);
    vi.mocked(documentLinksApi.create).mockReset();
  });

  afterEach(() => Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal'));

  it('передаёт замену черновика с правками в одну операцию', async () => {
    const saveAndShare = vi.fn(async () => replacement);
    render(
      <MemoryRouter>
        <DocumentShare
          article={article}
          draftNeedsSave
          saveAndShare={saveAndShare}
          getSession={getSession}
        />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Поделиться' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(await dialog.findByRole('button', { name: 'Заменить ссылку' }));
    await user.click(dialog.getByRole('button', { name: /Сохранить и\s+заменить ссылку/ }));
    const address = await dialog.findByRole('textbox', { name: 'Адрес ссылки' });
    expect((address as HTMLInputElement).value).toContain('#key=local-fixture');
    expect(saveAndShare).toHaveBeenCalledTimes(1);
    expect(saveAndShare).toHaveBeenCalledWith(3, 'same-session');
    expect(documentLinksApi.create).not.toHaveBeenCalled();
  });

  it('подтверждает нулевую редакцию сохранённого черновика', async () => {
    vi.mocked(documentLinksApi.create).mockResolvedValue({ data: replacement } as never);
    render(
      <MemoryRouter>
        <DocumentShare article={article} getSession={getSession} />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Поделиться' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.click(await dialog.findByRole('button', { name: 'Заменить ссылку' }));
    await user.click(dialog.getByRole('button', { name: 'Заменить ссылку' }));
    expect(documentLinksApi.create).toHaveBeenCalledTimes(1);
    expect(documentLinksApi.create).toHaveBeenCalledWith(1, 'draft', 3, 0, 'same-session');
  });
});
