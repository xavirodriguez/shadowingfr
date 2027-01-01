import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { applyThemeClass, resolveInitialTheme } from './appearance/theme.ts';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({ immediate: true });
}

applyThemeClass(resolveInitialTheme());

createRoot(document.getElementById('root')!).render(<App />);
