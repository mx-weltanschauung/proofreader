import ReactDOM from 'react-dom/client';
import App from './App.tsx';
import { initializeInterfaceLanguage } from './i18n';
import { initialNamespaces } from './i18n/routeNamespaces';
import './fonts';
import './index.css';

void initializeInterfaceLanguage(initialNamespaces(window.location.pathname)).then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
});
