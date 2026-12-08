import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';

// Embedded in a website page (WordPress plugin iframe, ?embed=1): the host page already shows
// its own header and footer, so the app drops its own and fills the frame.
if (new URLSearchParams(window.location.search).has('embed')) {
  document.documentElement.classList.add('embed');
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
