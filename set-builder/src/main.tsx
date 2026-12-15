import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';

// Sync across devices: the Set Builder is served inside the main app, which holds the shared sync script.
// Saved data here syncs once a GitHub token is added in the main app's Sync tab.
const sync = document.createElement('script');
sync.src = new URL('../js/sync.js', document.baseURI).href;
sync.onload = () => window.CrateSync?.start();
document.head.appendChild(sync);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
