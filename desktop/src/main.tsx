import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import AppErrorBoundary from './components/AppErrorBoundary';
import './theme.css';
import './feat-grants.css';
import './responsive.css';
import './levelup.css';
import './new-character.css';
import './spawn.css';
import './dashboard.css';
import './map-text.css';

const rootElement = document.getElementById('root');
if (rootElement) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(<AppErrorBoundary><App /></AppErrorBoundary>);
}
