import type { NavigateOptions, To } from 'react-router';

// BrowserRouter и MemoryRouter используют декларативный режим. В этом
// режиме navigate возвращает void. См. Return Type Augmentation в useNavigate.
declare module 'react-router' {
  interface NavigateFunction {
    (to: To, options?: NavigateOptions): void;
    (delta: number): void;
  }
}
