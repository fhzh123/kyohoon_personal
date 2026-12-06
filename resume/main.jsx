// Resume entry: mounts the React app into #root.
import React from 'react';
import {createRoot} from 'react-dom/client';
import App from './src/App.js';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
