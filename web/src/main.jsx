import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'allo-font/friendly'; // Allo (variable weight, roundness 50), SIL OFL
import '@/styles/globals.css'; // BoardUI: Tailwind, tokens, type scale
import { DirectionProvider } from '@/components/foundations/direction/direction';
import App from './App.jsx';
import './styles.css';
import { applyPrefs } from './Settings.jsx';

applyPrefs(); // theme + accent before the first paint

createRoot(document.getElementById('root')).render(<StrictMode><DirectionProvider locale="en-US"><App /></DirectionProvider></StrictMode>);
