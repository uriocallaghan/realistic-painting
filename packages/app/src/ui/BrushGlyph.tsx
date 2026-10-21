import type { BrushShape } from '@linseed/engine';

/** Small silhouettes of the brush heads, 24×24. */
export function BrushGlyph({ shape, size = 22 }: { shape: BrushShape; size?: number }) {
  const common = { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true as const };
  const ferrule = (
    <rect x="9" y="15" width="6" height="7" rx="1" fill="currentColor" opacity="0.45" />
  );
  switch (shape) {
    case 'bright':
      return (
        <svg {...common}>
          <rect x="7" y="7" width="10" height="8" rx="1" fill="currentColor" />
          {ferrule}
        </svg>
      );
    case 'filbert':
      return (
        <svg {...common}>
          <path d="M7 15V9a5 5 0 0 1 10 0v6z" fill="currentColor" />
          {ferrule}
        </svg>
      );
    case 'round':
      return (
        <svg {...common}>
          <path d="M12 2l4 13h-8z" fill="currentColor" />
          {ferrule}
        </svg>
      );
    case 'fan':
      return (
        <svg {...common}>
          <path
            d="M12 15L3 5M12 15L7 3M12 15l5-12M12 15l9-10"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
          />
          {ferrule}
        </svg>
      );
    case 'knife':
      return (
        <svg {...common}>
          <path d="M5 4h8l6 7-2 4H5z" fill="currentColor" />
          <rect x="10" y="16" width="4" height="6" rx="1" fill="currentColor" opacity="0.45" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M7 15V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v10z" fill="currentColor" />
          {ferrule}
        </svg>
      );
  }
}
