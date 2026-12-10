import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { isNativePlatform } from './utils/platform.ts';
import './index.css';

declare global {
  interface Window {
    __novaUpdateSW?: (reloadPage?: boolean) => Promise<void>;
  }
}

if (!isNativePlatform()) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      window.dispatchEvent(new CustomEvent('nova:sw-update-ready'));
    },
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        if (registration.waiting) {
          window.dispatchEvent(new CustomEvent('nova:sw-update-ready'));
        }
        window.setInterval(() => {
          void registration.update().catch(() => undefined);
        }, 10 * 60 * 1000);
      }
    },
  });

  window.__novaUpdateSW = updateSW;

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      window.dispatchEvent(new CustomEvent('nova:sw-controller-changed'));
    });
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
