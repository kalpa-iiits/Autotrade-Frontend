import type { SizingDraft } from '../strategies'
import { Seg, fmtQty } from './ui'

/** Fixed quantity or capital per trade, with the strategy's hard cap spelled out. */
export function SizingFields({ draft, onChange, defaultQty, cap, allowCapital = true, defaultOneLot = false, lotSize }: { draft: SizingDraft; onChange: (d: SizingDraft) => void; defaultQty: number; cap: number; allowCapital?: boolean; defaultOneLot?: boolean; lotSize?: number }) {
  const units = Number(draft.qty)
  const lots = lotSize && units / lotSize
  return (
    <div className="stack" style={{ gap: 6 }}>
      <span style={{ fontSize: 12, color: 'var(--muted)' }}>Position size</span>
      <div className="row" style={{ gap: 10, alignItems: 'flex-end' }}>
        <Seg
          label="Position size"
          value={draft.mode}
          onChange={(mode) => onChange({ ...draft, mode })}
          options={allowCapital ? [{ value: 'fixed', label: 'Fixed quantity' }, { value: 'capital', label: 'Capital per trade' }] : [{ value: 'fixed', label: 'Fixed quantity' }]}
        />
        {draft.mode === 'fixed' ? (
          <label className="field">
            Units per trade
            <input
              className="mono"
              style={{ width: 130 }}
              inputMode="numeric"
              placeholder={lotSize ? `e.g. ${fmtQty(lotSize)}` : 'Enter units'}
              value={draft.qty}
              onChange={(e) => onChange({ ...draft, qty: e.target.value.replace(/\D/g, '') })}
            />
          </label>
        ) : (
          <input
            className="mono"
            style={{ width: 160 }}
            inputMode="decimal"
            aria-label="Capital per trade (₹)"
            placeholder="₹ per trade"
            value={draft.capital}
            onChange={(e) => onChange({ ...draft, capital: e.target.value.replace(/[^\d.]/g, '') })}
          />
        )}
      </div>
      <span className="field-note">
        {draft.mode === 'fixed'
          ? `Leave blank to trade ${defaultOneLot ? 'one lot of the selected contract' : `${fmtQty(defaultQty)} units`}. Maximum ${fmtQty(cap)} units.`
          : `Each entry buys as many units as this pays for at the entry price, in whole lots, up to ${fmtQty(cap)} unit${cap === 1 ? '' : 's'} (the strategy’s limit).`}
      </span>
      {draft.mode === 'fixed' && lotSize && (
        <span className="field-note">
          {lots && Number.isInteger(lots)
            ? `${fmtQty(units)} units = ${fmtQty(lots)} ${lots === 1 ? 'lot' : 'lots'}.`
            : `1 lot = ${fmtQty(lotSize)} units. Enter a multiple of ${fmtQty(lotSize)}.`}
        </span>
      )}
    </div>
  )
}
