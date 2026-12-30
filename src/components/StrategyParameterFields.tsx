import type { StrategyParameters } from '../api/types'

type ParameterKey = keyof StrategyParameters
export type ParameterDraft = Partial<Record<ParameterKey, string>>
export type ParameterField = {
  key: ParameterKey
  query: string
  title: string
  label: string
  min: number
  exclusiveMin?: boolean
  max?: number
  step: 1 | 'any'
  summary: (value: number) => string
}

export const STRATEGY_PARAMETERS: readonly ParameterField[] = [
  { key: 'ema_length', query: 'ema', title: 'EMA length', label: 'EMA length (candles)',
    min: 2, max: 4500, step: 1, summary: (value) => `EMA ${value}` },
  { key: 'take_profit_points', query: 'tp', title: 'Take profit per trade', label: 'Take profit per trade (points)',
    min: 0.01, step: 'any', summary: (value) => `TP ${value} points` },
  { key: 'daily_profit_points', query: 'daily_goal', title: 'Daily profit target', label: 'Daily profit target (points)',
    min: 0, step: 'any', summary: (value) => value === 0 ? 'Daily target off' : `Daily target ${value} points` },
  { key: 'daily_trade_cap', query: 'trade_cap', title: 'Daily trade cap', label: 'Daily trade cap (entries)',
    min: 0, step: 1, summary: (value) => value === 0 ? 'Trade cap off' : `Trade cap ${value}` },
  { key: 'reference_price', query: 'reference', title: 'Reference price', label: 'Reference price',
    min: 0, exclusiveMin: true, step: 'any', summary: (value) => `Reference ${value}` },
]

export function supportsParameter(field: ParameterField, value: unknown): boolean {
  return typeof value === 'number' || (field.key === 'reference_price' && value === null)
}

export function readParameter(field: ParameterField, value: string | null): number | undefined {
  if (value == null || !value.trim()) return undefined
  const number = Number(value)
  if (!Number.isFinite(number) || number < field.min || number > (field.max ?? Infinity)) return undefined
  if (field.exclusiveMin && number === field.min) return undefined
  return field.step === 1 && !Number.isSafeInteger(number) ? undefined : number
}

export function resolveParameters(source: StrategyParameters | Record<string, unknown>, draft: ParameterDraft): StrategyParameters | null {
  const values: StrategyParameters = {}
  for (const field of STRATEGY_PARAMETERS) {
    const initial = source[field.key]
    if (!supportsParameter(field, initial)) continue
    const value = readParameter(field, draft[field.key] ?? String(initial ?? ''))
    if (value == null) return null
    values[field.key] = value
  }
  return values
}

export function StrategyParameterFields({ source, draft, onChange }: {
  source: StrategyParameters | Record<string, unknown>; draft: ParameterDraft; onChange: (draft: ParameterDraft) => void
}) {
  const fields = STRATEGY_PARAMETERS.filter((field) => supportsParameter(field, source[field.key]))
  if (!fields.length) return null
  return <div className="row">{fields.map((field) => (
    <StrategyParameterField key={field.key} field={field} value={draft[field.key] ?? String(source[field.key] ?? '')}
      onChange={(value) => onChange({ ...draft, [field.key]: value })} />
  ))}</div>
}

export function StrategyParameterField({ field, value, onChange }: {
  field: ParameterField; value: string; onChange: (value: string) => void
}) {
  return (
    <label className="field">
      {field.label}
      <input className="mono" type="number" aria-label={field.label} min={field.min} max={field.max} step={field.step} value={value} required
        onChange={(event) => onChange(event.target.value)} />
      {field.min === 0 && !field.exclusiveMin && <span className="field-note">0 turns this limit off.</span>}
    </label>
  )
}
