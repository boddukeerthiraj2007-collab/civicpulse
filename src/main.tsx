import { createRoot } from 'react-dom/client';
import 'leaflet/dist/leaflet.css';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import { SupabaseProvider } from './lib/SupabaseContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <SupabaseProvider>
      <App />
    </SupabaseProvider>
  </ErrorBoundary>
);
