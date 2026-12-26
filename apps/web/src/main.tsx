import { createRoot } from 'react-dom/client';
import { App } from './App';
import './style.css';
createRoot(document.getElementById('root')!).render(<App/>);
if (import.meta.env.PROD && !window.shashaDesktop && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(()=>{/* Installation is optional; never cache private data. */});
}
