import { createRoot } from 'react-dom/client';
import App from './App';
import { useStore } from './state/store';
import './styles.css';

// StrictMode is intentionally not used: its double-mounting of drei <Html> portals inside the
// R3F canvas triggers React "synchronously unmount a root" warnings and duplicate API calls.
if (import.meta.env.DEV) (window as unknown as { __crowdos: typeof useStore }).__crowdos = useStore;

createRoot(document.getElementById('root')!).render(<App />);
