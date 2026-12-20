import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('../services/api', () => ({
  authApi: {
    login: vi.fn().mockResolvedValue({
      data: { user: { id: 1, email: 'e@x.io', role: 'editor' }, token: 'tok' },
    }),
    me: vi.fn(),
  },
}));

import { InterfaceLanguageSelector } from '../components/InterfaceLanguageSelector';
import { initializeInterfaceLanguage } from '../i18n';
import { UI_LANGUAGE_KEY } from '../i18n/languages';
import { TranslationScope } from '../i18n/TranslationScope';
import { authApi } from '../services/api';
import { Login } from './Login';
import { useAuth } from '../hooks/useAuth';

const TARGET = '/works/6/pages/493/edit';

function CurrentAddress() {
  const location = useLocation();
  return <output data-testid="address">{location.pathname + location.search}</output>;
}

function renderAt(entry: string, preview = false) {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      {preview && <InterfaceLanguageSelector />}
      {preview && <CurrentAddress />}
      <Routes>
        <Route
          path="/login"
          element={
            <TranslationScope namespace="auth">
              <Login />
            </TranslationScope>
          }
        />
        <Route path="/" element={<div>home page</div>} />
        <Route path={TARGET} element={<div>edit page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function submitLogin() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Почта'), 'e@x.io');
  await user.type(screen.getByLabelText('Пароль'), 'secret');
  await user.click(screen.getByRole('button', { name: 'Войти' }));
}

describe('Login', () => {
  it('форма входа подписана по-русски', () => {
    renderAt('/login');
    expect(screen.getByRole('heading', { name: 'Вход' })).toBeInTheDocument();
    expect(screen.getByLabelText('Почта')).toBeInTheDocument();
    expect(screen.getByLabelText('Пароль')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Войти' })).toBeInTheDocument();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
  });

  afterEach(() => vi.unstubAllEnvs());

  it('переводит форму и уже показанную ошибку, сохраняет поля, next и выбранный язык', async () => {
    vi.stubEnv('VITE_INTERFACE_I18N', undefined);
    const entry = `/login?next=${encodeURIComponent(TARGET)}`;
    vi.mocked(authApi.login).mockRejectedValueOnce({
      response: { status: 401, data: { message: 'Проверьте почту и пароль' } },
    });
    const first = renderAt(entry, true);
    await submitLogin();
    expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте почту и пароль');
    const user = userEvent.setup();
    const selector = screen.getByRole('combobox', { name: 'Язык интерфейса' });
    await user.selectOptions(selector, 'en');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeVisible();
    expect(screen.getByLabelText('Email')).toHaveValue('e@x.io');
    expect(screen.getByLabelText('Password')).toHaveValue('secret');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not sign in');
    expect(screen.getByTestId('address')).toHaveTextContent(entry);
    expect(document.documentElement.lang).toBe('en');

    await user.selectOptions(selector, 'ru');
    expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте почту и пароль');
    await user.selectOptions(selector, 'en');
    await screen.findByRole('heading', { name: 'Sign in' });
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('edit page')).toBeVisible();
    expect(localStorage.getItem(UI_LANGUAGE_KEY)).toBe('en');

    first.unmount();
    useAuth.setState({ user: null, token: null, isAuthenticated: false, isLoading: false });
    await act(() => initializeInterfaceLanguage(['auth']));
    renderAt(entry, true);
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  });

  it('после входа возвращает на адрес из next', async () => {
    renderAt(`/login?next=${encodeURIComponent(TARGET)}`);
    await submitLogin();
    await waitFor(() => expect(screen.getByText('edit page')).toBeInTheDocument());
  });

  it('внешний next игнорируется — уводит на главную', async () => {
    renderAt('/login?next=https%3A%2F%2Fevil.example');
    await submitLogin();
    await waitFor(() => expect(screen.getByText('home page')).toBeInTheDocument());
  });

  it('без next уводит на главную', async () => {
    renderAt('/login');
    await submitLogin();
    await waitFor(() => expect(screen.getByText('home page')).toBeInTheDocument());
  });

  it('уже залогиненного сразу отправляет по next, не показывая форму', () => {
    useAuth.setState({
      user: { id: 1, email: 'e@x.io', role: 'editor' },
      token: 'tok',
      isAuthenticated: true,
      isLoading: false,
    });
    renderAt(`/login?next=${encodeURIComponent(TARGET)}`);
    expect(screen.getByText('edit page')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Войти' })).toBeNull();
  });

  it('уже залогиненного с внешним next уводит на главную, а не на внешний адрес', () => {
    useAuth.setState({
      user: { id: 1, email: 'e@x.io', role: 'editor' },
      token: 'tok',
      isAuthenticated: true,
      isLoading: false,
    });
    renderAt('/login?next=https%3A%2F%2Fevil.example');
    expect(screen.getByText('home page')).toBeInTheDocument();
  });
});
