import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { setupPwa } from './pwa';
import { warmUpTts } from './lib/tts';
import './app/styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('找不到 #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
setupPwa();
warmUpTts();
