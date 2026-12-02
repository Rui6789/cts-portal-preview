export type MotifVariant = 'circuit' | 'structure' | 'flow';

export function motifFor(icon: string | undefined, index: number): MotifVariant {
  const key = (icon || '').toLowerCase();
  if (/circuit|bolt|chip|电|flash|zap/.test(key)) return 'circuit';
  if (/struct|beam|frame|build|bridge|结构/.test(key)) return 'structure';
  if (/flow|wave|chart|fluid|signal|data/.test(key)) return 'flow';
  return (['circuit', 'structure', 'flow'] as const)[index % 3];
}

const TONES: Record<MotifVariant, { a: string; b: string }> = {
  circuit: { a: '#22d3ee', b: '#6366f1' },
  structure: { a: '#818cf8', b: '#38bdf8' },
  flow: { a: '#2dd4bf', b: '#22d3ee' },
};

/** Pure-CSS/SVG tool motif artwork — no images, no external assets. */
export default function ToolMotif({
  variant,
  className = '',
  uid,
}: {
  variant: MotifVariant;
  className?: string;
  uid: string;
}) {
  const tone = TONES[variant];
  const gid = `mg-${uid}`;
  return (
    <svg
      className={`motif ${className}`}
      viewBox="0 0 240 140"
      role="presentation"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid slice"
    >
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={tone.a} />
          <stop offset="100%" stopColor={tone.b} />
        </linearGradient>
        <radialGradient id={`${gid}-glow`} cx="50%" cy="45%" r="60%">
          <stop offset="0%" stopColor={tone.a} stopOpacity="0.34" />
          <stop offset="100%" stopColor={tone.a} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="240" height="140" fill={`url(#${gid}-glow)`} />
      <g className="motif__grid">
        {Array.from({ length: 9 }).map((_, i) => (
          <line key={`v${i}`} x1={i * 30} y1="0" x2={i * 30} y2="140" />
        ))}
        {Array.from({ length: 6 }).map((_, i) => (
          <line key={`h${i}`} x1="0" y1={i * 28} x2="240" y2={i * 28} />
        ))}
      </g>
      {variant === 'circuit' ? (
        <g className="motif__ink" stroke={`url(#${gid})`}>
          <path d="M12 104h44l14-18h34" />
          <path d="M12 52h30l18 18h30l10 10h34" />
          <path d="M196 22v26l-16 14v22" />
          <path d="M152 118V96l16-12h28" />
          <rect x="98" y="46" width="46" height="46" rx="7" className="motif__chip" />
          <path d="M108 46V34M120 46V34M132 46V34M108 92v12M120 92v12M132 92v12" />
          <path d="M98 58H86M98 70H86M144 58h12M144 70h12" />
          {[
            [12, 104],
            [140, 116],
            [196, 22],
            [12, 52],
            [120, 69],
          ].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r={i === 4 ? 3.4 : 2.4} className="motif__node" />
          ))}
        </g>
      ) : null}
      {variant === 'structure' ? (
        <g className="motif__ink" stroke={`url(#${gid})`}>
          <path d="M34 110L104 70l72 24-70 26z" className="motif__slab" />
          <path d="M34 110V58l70-32 72 32v42" />
          <path d="M34 58l70 32 72-32M104 90V26M104 26l-70 32M104 26l72 32" />
          <path d="M62 44v54M146 44v58M34 84l70 32 72-30" />
          <path d="M62 44l42 20 42-20M62 98l42-8 42 10" />
          {[
            [34, 58],
            [104, 26],
            [176, 58],
            [104, 90],
            [62, 98],
            [146, 102],
          ].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="2.6" className="motif__node" />
          ))}
        </g>
      ) : null}
      {variant === 'flow' ? (
        <g className="motif__ink" stroke={`url(#${gid})`}>
          <path d="M8 92c26 0 30-42 56-42s30 60 56 60 28-48 56-48 26 26 56 26" />
          <path d="M8 112c26 0 30-42 56-42s30 60 56 60 28-48 56-48 26 26 56 26" opacity="0.5" />
          <path d="M8 72c26 0 30-42 56-42s30 60 56 60 28-48 56-48 26 26 56 26" opacity="0.3" />
          <path d="M48 140V98M88 140v-30M128 140v-22M168 140v-40M208 140v-26" className="motif__bars" />
          {[
            [36, 78],
            [92, 50],
            [148, 110],
            [204, 62],
          ].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="3" className="motif__node" />
          ))}
        </g>
      ) : null}
      <rect x="0.5" y="0.5" width="239" height="139" className="motif__frame" />
    </svg>
  );
}
