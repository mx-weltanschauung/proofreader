import { changeInterfaceLanguage, loadNamespace } from '../../i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AxiosResponse } from 'axios';
import { settingsApi } from '../../services/api';
import { setHelpRequestsEnabled } from '../../services/helpAvailability';
import { SettingsAdmin } from './SettingsAdmin';

vi.mock('../../services/api', () => ({
  settingsApi: { get: vi.fn(), update: vi.fn(), setHelpRequestsEnabled: vi.fn() },
}));

function ok<T>(data: T): Promise<AxiosResponse<T>> {
  return Promise.resolve({ data } as AxiosResponse<T>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(settingsApi.get).mockReturnValue(
    ok({ suggestions_per_hour: 5, help_requests_enabled: true }),
  );
});

describe('SettingsAdmin', () => {
  it('берёт состояние переключателя из статуса раздела, даже если общий ответ настроек устарел', async () => {
    setHelpRequestsEnabled(false);
    render(<SettingsAdmin />);
    expect(await screen.findByRole('switch', { name: 'Раздел «Нужна помощь»' })).not.toBeChecked();
  });

  it('выключает просьбы сразу при переключении и показывает подтверждённое состояние', async () => {
    vi.mocked(settingsApi.setHelpRequestsEnabled).mockReturnValueOnce(
      ok({ help_requests_enabled: false }),
    );
    render(<SettingsAdmin />);
    const toggle = await screen.findByRole('switch', { name: 'Раздел «Нужна помощь»' });
    expect(toggle).toBeChecked();
    await userEvent.click(toggle);
    expect(settingsApi.setHelpRequestsEnabled).toHaveBeenCalledWith(false);
    await waitFor(() => expect(toggle).not.toBeChecked());
  });

  it('оставляет раздел включённым при ошибке сохранения', async () => {
    vi.mocked(settingsApi.setHelpRequestsEnabled).mockRejectedValueOnce(new Error('db down'));
    render(<SettingsAdmin />);
    const toggle = await screen.findByRole('switch', { name: 'Раздел «Нужна помощь»' });
    await userEvent.click(toggle);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Не удалось сохранить состояние раздела',
    );
    expect(toggle).toBeChecked();
  });

  it('показывает сохранённый предел и объясняет скользящий час', async () => {
    render(<SettingsAdmin />);
    expect(
      await screen.findByRole('spinbutton', { name: 'Предложений правок за час' }),
    ).toHaveValue(5);
    expect(screen.getByText(/скользящий час/i)).toBeInTheDocument();
  });

  it('сохраняет новое число и показывает ответ сервера', async () => {
    vi.mocked(settingsApi.update).mockReturnValue(ok({ suggestions_per_hour: 7 }));
    render(<SettingsAdmin />);
    const input = await screen.findByRole('spinbutton', { name: 'Предложений правок за час' });
    fireEvent.change(input, { target: { value: '7' } });
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(settingsApi.update).toHaveBeenCalledWith(7));
    expect(await screen.findByText('Сохранено')).toBeInTheDocument();
    expect(input).toHaveValue(7);
  });

  it.each(['', '0', '-1', '1.5'])('не отправляет недопустимое значение %s', async (value) => {
    render(<SettingsAdmin />);
    const input = await screen.findByRole('spinbutton', { name: 'Предложений правок за час' });
    fireEvent.change(input, { target: { value } });
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    expect(settingsApi.update).not.toHaveBeenCalled();
  });

  it('сохраняет несохранённый предел при смене языка', async () => {
    vi.mocked(settingsApi.update).mockReturnValueOnce(ok({ suggestions_per_hour: 17 }));
    render(<SettingsAdmin />);
    const input = await screen.findByRole('spinbutton', { name: 'Предложений правок за час' });
    fireEvent.change(input, { target: { value: '17' } });
    await loadNamespace('en', 'admin');
    await act(() => changeInterfaceLanguage('en'));
    expect(screen.getByRole('spinbutton', { name: 'Edit suggestions per hour' })).toBe(input);
    expect(input).toHaveValue(17);
    expect(settingsApi.get).toHaveBeenCalledTimes(1);
    expect(settingsApi.update).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved')).toBeVisible();
    expect(settingsApi.update).toHaveBeenCalledWith(17);
  });

  it('показывает ошибку загрузки', async () => {
    vi.mocked(settingsApi.get).mockRejectedValue(new Error('db down'));
    render(<SettingsAdmin />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить настройки');
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
  });

  it('показывает ошибку сохранения и сохраняет ввод', async () => {
    vi.mocked(settingsApi.update).mockRejectedValue(new Error('db down'));
    render(<SettingsAdmin />);
    const input = await screen.findByRole('spinbutton', { name: 'Предложений правок за час' });
    fireEvent.change(input, { target: { value: '7' } });
    await userEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось сохранить настройки');
    expect(input).toHaveValue(7);
    expect(screen.queryByText('Сохранено')).toBeNull();
  });
});
