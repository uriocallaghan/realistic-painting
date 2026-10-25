/** A labelled range row: label (with an optional glyph), fat touch track, value. */
export function Slider(p: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (v: number) => string;
  onChange: (v: number) => void;
  icon?: React.ReactNode;
  testId?: string;
}) {
  return (
    <div className="row">
      <label>
        {p.icon && <span className="ic">{p.icon}</span>}
        <span className="txt">{p.label}</span>
      </label>
      <input
        type="range"
        min={p.min}
        max={p.max}
        step={p.step ?? 0.01}
        value={p.value}
        aria-label={p.label}
        data-testid={p.testId}
        onChange={(e) => p.onChange(parseFloat(e.target.value))}
      />
      <output>{p.format ? p.format(p.value) : p.value.toFixed(2)}</output>
    </div>
  );
}
