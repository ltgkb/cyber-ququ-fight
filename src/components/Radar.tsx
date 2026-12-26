// 六维能力雷达图（SVG 手写，不引图表库）。values 为 0–100。
export const ABILITY_DIMS = [
  { id: 'opening', label: '立论' },
  { id: 'attack', label: '攻击' },
  { id: 'defense', label: '防御' },
  { id: 'logic', label: '逻辑' },
  { id: 'evidence', label: '证据' },
  { id: 'adaptation', label: '应变' },
] as const

export type RadarSeries = { label: string; color: string; values: Record<string, number> }

export default function Radar({ series, size = 260 }: { series: RadarSeries[]; size?: number }) {
  const cx = size / 2, cy = size / 2, radius = size / 2 - 34
  const point = (index: number, value: number) => {
    const angle = (Math.PI * 2 * index) / ABILITY_DIMS.length - Math.PI / 2
    const r = (radius * Math.min(100, Math.max(0, value))) / 100
    return [cx + r * Math.cos(angle), cy + r * Math.sin(angle)] as const
  }
  const polygon = (values: Record<string, number>) =>
    ABILITY_DIMS.map((dim, i) => point(i, values[dim.id] ?? 0).join(',')).join(' ')
  const ring = (fraction: number) =>
    ABILITY_DIMS.map((_, i) => point(i, fraction * 100).join(',')).join(' ')
  return (
    <figure className="radar-figure" style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${size} ${size}`} width="100%" style={{ maxWidth: size, display: 'block', margin: '0 auto' }}
        role="img" aria-label={`六维能力雷达图：${series.map(s => `${s.label} ${ABILITY_DIMS.map(d => `${d.label}${Math.round(s.values[d.id] ?? 0)}`).join('、')}`).join('；')}`}>
        {[0.25, 0.5, 0.75, 1].map(f => (
          <polygon key={f} points={ring(f)} fill="none" stroke="var(--line, #2a323c)" strokeWidth="1" />
        ))}
        {ABILITY_DIMS.map((dim, i) => {
          const [x, y] = point(i, 100)
          const [lx, ly] = point(i, 122)
          return (
            <g key={dim.id}>
              <line x1={cx} y1={cy} x2={x} y2={y} stroke="var(--line, #2a323c)" strokeWidth="1" />
              <text x={lx} y={ly} textAnchor="middle" dominantBaseline="middle"
                fontSize="12" fill="var(--muted, #9aa7b4)">{dim.label}</text>
            </g>
          )
        })}
        {series.map(s => (
          <g key={s.label}>
            <polygon points={polygon(s.values)} fill={s.color} fillOpacity="0.22" stroke={s.color} strokeWidth="2" />
            {ABILITY_DIMS.map((dim, i) => {
              const [x, y] = point(i, s.values[dim.id] ?? 0)
              return <circle key={dim.id} cx={x} cy={y} r="3" fill={s.color} />
            })}
          </g>
        ))}
      </svg>
      {series.length > 1 && (
        <figcaption style={{ display: 'flex', gap: 16, justifyContent: 'center', fontSize: 12 }}>
          {series.map(s => (
            <span key={s.label}><i style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 2, background: s.color, marginRight: 6 }} />{s.label}</span>
          ))}
        </figcaption>
      )}
    </figure>
  )
}
