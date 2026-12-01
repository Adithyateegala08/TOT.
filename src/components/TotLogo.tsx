interface TotLogoProps {
  variant?: 'dark' | 'light';
  size?: 'sm' | 'lg';
}

export function TotLogo({ variant = 'dark', size = 'sm' }: TotLogoProps) {
  const isLight = variant === 'light';
  const strokeMain = isLight ? '#BAE6FD' : '#1D4ED8';
  const textMain = isLight ? '#FFFFFF' : '#0F172A';
  const clockAccent = isLight ? '#FFFFFF' : '#1D4ED8';
  const chestBg = isLight ? '#0284C7' : '#DBEAFE';

  const dimensions =
    size === 'lg'
      ? {
          width: 144,
          height: 84,
          captionClass: 'text-xs sm:text-sm font-display font-bold tracking-wide mt-1',
        }
      : {
          width: 58,
          height: 34,
          captionClass: 'text-[10px] font-display font-bold tracking-tight leading-none mt-0.5',
        };

  return (
    <span className="inline-flex flex-col items-center justify-center whitespace-nowrap shrink-0">
      <svg
        width={dimensions.width}
        height={dimensions.height}
        viewBox="0 0 144 84"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        role="img"
        aria-label="TOT — Treatment on Time logo"
        className="shrink-0"
      >
        {/* Stethoscope outer tubing surrounding TOT */}
        <path
          d="M28 16 C12 20, 8 36, 12 50 C17 66, 42 74, 72 74 C102 74, 126 66, 130 48 C133 34, 126 20, 112 16"
          stroke={strokeMain}
          strokeWidth="4.2"
          strokeLinecap="round"
        />
        {/* Stethoscope earpieces at top-left and top-right */}
        <circle cx="31" cy="15" r="4" fill={clockAccent} />
        <circle cx="109" cy="15" r="4" fill={clockAccent} />

        {/* Stethoscope chestpiece diaphragm */}
        <circle
          cx="126"
          cy="56"
          r="9"
          fill={chestBg}
          stroke={strokeMain}
          strokeWidth="3.2"
        />
        <circle cx="126" cy="56" r="3.2" fill={clockAccent} />

        {/* Left T */}
        <path
          d="M28 29 H50 M39 29 V57"
          stroke={textMain}
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Center O as a Clock */}
        <circle
          cx="72"
          cy="43"
          r="14.5"
          stroke={clockAccent}
          strokeWidth="4.5"
        />
        {/* Clock tick marks */}
        <path
          d="M72 31.5 V33.5 M72 52.5 V54.5 M60.5 43 H62.5 M81.5 43 H83.5"
          stroke={clockAccent}
          strokeWidth="2"
          strokeLinecap="round"
        />
        {/* Clock hands pointing to 10:10 */}
        <path
          d="M72 43 V35.5 M72 43 L78 46.5"
          stroke={textMain}
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <circle cx="72" cy="43" r="2" fill={textMain} />

        {/* Right T */}
        <path
          d="M94 29 H116 M105 29 V57"
          stroke={textMain}
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span
        className={`${dimensions.captionClass} ${
          isLight ? 'text-sky-100' : 'text-blue-900'
        }`}
      >
        Treatment on Time
      </span>
    </span>
  );
}
