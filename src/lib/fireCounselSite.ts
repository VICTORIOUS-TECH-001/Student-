/** Fire Counsel's main site. Set VITE_FIRE_COUNSEL_URL when building if its address changes. */
export const FIRE_COUNSEL_URL = new URL(import.meta.env.VITE_FIRE_COUNSEL_URL || 'https://fire-counsel-2.onrender.com').origin;
