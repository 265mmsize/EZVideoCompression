import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import { AuthGate } from './features/security/AuthGate';

const container = document.getElementById('root');
if (!container) throw new Error('루트 요소(#root)를 찾을 수 없습니다');

createRoot(container).render(
  <StrictMode>
    <AuthGate />
  </StrictMode>,
);
