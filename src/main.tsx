import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { applyThemeToDocument, loadThemeSettings } from './lib/theme';
import './index.css';

// Apply saved theme synchronously before first paint to prevent flash of wrong theme.
applyThemeToDocument(loadThemeSettings());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
