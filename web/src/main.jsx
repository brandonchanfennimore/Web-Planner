import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
import { applyPrefs } from './Settings.jsx';

applyPrefs(); // theme + accent before the first paint

createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>);
