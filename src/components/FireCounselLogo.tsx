import React, { useId } from 'react';

export const FireCounselLogo: React.FC<{ className?: string }> = ({ className = 'w-9 h-9' }) => {
  // A hidden copy of the logo must not own the gradients a visible copy uses.
  const id = useId();
  return (
  <svg
    viewBox="0 0 100 108"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <defs>
      <linearGradient id={`${id}fc-hex-bg`} x1="50" y1="4" x2="50" y2="104" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#35363E" />
        <stop offset="55%" stopColor="#1B1C22" />
        <stop offset="100%" stopColor="#121216" />
      </linearGradient>
      <linearGradient id={`${id}fc-hex-stroke`} x1="50" y1="4" x2="50" y2="104" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#6B6D7A" stopOpacity="0.8" />
        <stop offset="100%" stopColor="#2A2B33" stopOpacity="0.9" />
      </linearGradient>
      <linearGradient id={`${id}fc-flame-outer`} x1="50" y1="26" x2="50" y2="80" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FF5A1F" />
        <stop offset="100%" stopColor="#EA580C" />
      </linearGradient>
      <linearGradient id={`${id}fc-flame-mid`} x1="50" y1="38" x2="50" y2="80" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FF9E2C" />
        <stop offset="100%" stopColor="#F97316" />
      </linearGradient>
      <linearGradient id={`${id}fc-flame-core`} x1="50" y1="54" x2="50" y2="79" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFF3C4" />
        <stop offset="100%" stopColor="#FDBA74" />
      </linearGradient>
    </defs>

    <path
      d="M50 4L92 28V80L50 104L8 80V28L50 4Z"
      fill={`url(#${id}fc-hex-bg)`}
      stroke={`url(#${id}fc-hex-stroke)`}
      strokeWidth="2.5"
    />
    <circle cx="48" cy="18" r="1.8" fill="#FDBA74" opacity="0.7" />
    <circle cx="60" cy="30" r="2.6" fill="#FB923C" opacity="0.85" />
    <path
      d="M50 26C50 26 74 44 74 63C74 74 64 81 50 81C36 81 26 74 26 63C26 49 38 37 50 26Z"
      fill={`url(#${id}fc-flame-outer)`}
    />
    <path
      d="M46 37C46 37 64 50 64 65C64 74 57 80 48 80C39 80 32 74 32 65C32 54 39 45 46 37Z"
      fill={`url(#${id}fc-flame-mid)`}
    />
    <path
      d="M52 53C52 53 61 61 61 70C61 76 56 80 50 80C44 80 40 76 40 70C40 62 46 57 52 53Z"
      fill={`url(#${id}fc-flame-core)`}
    />
    <rect x="27" y="79" width="46" height="8" rx="4" fill="#9A5B25" opacity="0.9" />
  </svg>
);
};
