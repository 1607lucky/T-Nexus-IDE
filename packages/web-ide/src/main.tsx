import React from 'react';
import { createRoot } from 'react-dom/client';
import '@chat/styles.css';
import '@chat/session.css';
import '@chat/markdown.css';
import './tokens.css';
import './product.css';
import './modals.css';
import { WebIdeApp } from './App';

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(<WebIdeApp />);
}
