import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useAuth } from '../hooks/useAuth';
import type { User } from '../types';
import { ScansHiddenToggle } from './ScansHiddenToggle';

const asRole = (role: User['role']) =>
  useAuth.setState({
    user: { id: 1, role } as User,
    token: 't',
    isAuthenticated: true,
    isLoading: false,
  });

describe('ScansHiddenToggle', () => {
  beforeEach(() => asRole('administrator'));
  afterEach(() => {
    vi.restoreAllMocks();
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  });

  it('доступен только администратору', () => {
    asRole('editor');
    render(<ScansHiddenToggle hidden={false} onToggle={vi.fn()} />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('перед скрытием предупреждает о выданных ссылках и требует причину', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.spyOn(window, 'prompt').mockReturnValue('  письмо  ');
    const onToggle = vi.fn().mockResolvedValue(undefined);
    render(<ScansHiddenToggle hidden={false} onToggle={onToggle} />);
    await userEvent.click(screen.getByRole('button', { name: 'Скрыть сканы' }));
    expect(confirm.mock.calls[0][0]).toMatch(/выданные ссылки|скачанные файлы/i);
    expect(onToggle).toHaveBeenCalledWith(true, 'письмо');
  });

  it('возвращает сканы работы после подтверждения причины', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('открыть свой флаг');
    const onToggle = vi.fn().mockResolvedValue(undefined);
    render(<ScansHiddenToggle hidden onToggle={onToggle} />);
    await userEvent.click(screen.getByRole('button', { name: 'Открыть сканы' }));
    expect(onToggle).toHaveBeenCalledWith(false, 'открыть свой флаг');
  });
});
