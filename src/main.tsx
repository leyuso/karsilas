import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { initSentry } from './lib/sentry';
import { attachGlobalErrorTelemetryListeners } from './services/errorTelemetryService';
import './index.css';

initSentry();
attachGlobalErrorTelemetryListeners();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);
