import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import { initSentry } from './lib/sentry';
import { attachGlobalErrorTelemetryListeners } from './services/errorTelemetryService';
import { installChunkMismatchRecovery } from './utils/chunkErrorRecovery';
import { initPWAInstallCapture } from './utils/pwaInstall';
import './index.css';

installChunkMismatchRecovery();
initPWAInstallCapture();
initSentry();
attachGlobalErrorTelemetryListeners();

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <AppUpdateBanner />
    <App />
  </AppErrorBoundary>
);
