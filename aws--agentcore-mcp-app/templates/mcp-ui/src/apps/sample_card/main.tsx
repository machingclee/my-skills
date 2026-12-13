import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SampleCardApp } from './SampleCardApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SampleCardApp />
  </StrictMode>,
);
