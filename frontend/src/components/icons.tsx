/** Значки наследуют цвет и скрыты от экранного диктора. Подпись задаёт элемент управления. */

interface IconProps {
  size?: number;
}

function Svg({ size = 20, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      {children}
    </svg>
  );
}

export function CatalogIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path
        d="M4 5h4v14H4zM8 5h4v14H8zM14 6l4-1 3.5 13.5-4 1zM3 19h11"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function PlayIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M8 5.5v13l11-6.5z" fill="currentColor" />
    </Svg>
  );
}

export function PauseIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" />
    </Svg>
  );
}

export function PrevIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M6 5h2v14H6zM19 5.5v13L9.5 12z" fill="currentColor" />
    </Svg>
  );
}

export function NextIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path d="M16 5h2v14h-2zM5 5.5v13L14.5 12z" fill="currentColor" />
    </Svg>
  );
}

export function DownloadIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path
        d="M12 4v10m0 0l-4.5-4.5M12 14l4.5-4.5M5 19h14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function LinkIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path
        d="m10 13.5 4-4m-5.5 6L7 17a3 3 0 0 1-4.25-4.25l4-4a3 3 0 0 1 4.25 0m4.5-.25L17 7a3 3 0 0 1 4.25 4.25l-4 4a3 3 0 0 1-4.25 0"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function CloseIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <path
        d="M6 6l12 12M18 6L6 18"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </Svg>
  );
}

/** Крутилка загрузки; вращение — в CSS (.icon-spin), под prefers-reduced-motion стоит. */
export function SpinnerIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <g className="icon-spin">
        <path
          d="M12 3a9 9 0 1 0 9 9"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </g>
    </Svg>
  );
}

export function GlobeIcon(p: IconProps) {
  return (
    <Svg {...p}>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" />
      <ellipse cx="12" cy="12" rx="4" ry="9" fill="none" stroke="currentColor" />
      <path d="M3 12h18" stroke="currentColor" />
    </Svg>
  );
}
