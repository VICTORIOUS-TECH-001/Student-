import { createRoot } from 'react-dom/client';
import { SocialAdminApp } from '../components/social/SocialAdminApp.tsx';
import '../index.css';

createRoot(document.getElementById('social-admin-root')!).render(<SocialAdminApp />);
