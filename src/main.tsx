import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles.css';

// Embedded in a website page (WordPress plugin iframe, ?embed=1): the host page already shows
// its own header and footer, so the app drops its own and fills the frame.
if (new URLSearchParams(window.location.search).has('embed')) {
  document.documentElement.classList.add('embed');
  // Narrow frames show the app as one long column: report its height so the host page can grow
  // the iframe instead of nesting a second scrollbar. Wide frames keep the fixed-height layout.
  if (window.parent !== window) {
    const narrow = window.matchMedia('(max-width: 999px)');
    let last = -1;
    const report = () => {
      const height = narrow.matches ? Math.ceil(document.documentElement.scrollHeight) : 0;
      if (height === last) return;
      last = height;
      window.parent.postMessage({ type: 'siscom-duct:height', height }, '*');
    };
    const resizeObserver = new ResizeObserver(report);
    resizeObserver.observe(document.body);
    narrow.addEventListener('change', report);
    window.addEventListener('load', report);
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
