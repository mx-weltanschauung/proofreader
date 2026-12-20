import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import { initializeInterfaceLanguage } from './i18n';
import { initialNamespaces } from './i18n/routeNamespaces';
import { restoreSessionAfterBackNavigation } from './services/session';
import './fonts';
import './index.css';

window.addEventListener('pageshow', restoreSessionAfterBackNavigation);

void initializeInterfaceLanguage(initialNamespaces(window.location.pathname)).then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
});
