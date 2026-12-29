export function readTakeProfit(value: string | null): number | null {
  const points = Number(value)
  return Number.isFinite(points) && points >= 0.01 ? points : null
}

export function TakeProfitField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="field">
      Take profit per trade (points)
      <input className="mono" type="number" min={0.01} step="any" value={value} required
        onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}

export function readEmaLength(value: string | null): number | null {
  const candles = Number(value)
  return Number.isInteger(candles) && candles >= 2 && candles <= 4500 ? candles : null
}

export function EmaLengthField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="field">
      EMA length (candles)
      <input className="mono" type="number" min={2} max={4500} step={1} value={value} required
        onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}
