import { useEffect, useState } from 'react'
import { errorMessage } from '../api/client'
import type { InstrumentSuggestion } from '../api/types'
import { isNseOption, searchInstruments } from '../strategies'
import { useDebounced } from './ui'

/** A symbol field that suggests the account broker's instruments as the user types.
 *  `onPick` (when given) handles a picked suggestion instead of `onChange`. */
export function InstrumentInput({ accountId, value, onChange, onPick, onExactMatch, listId, autoFocus, includeNiftyOptions = false, optionsOnly = false, includeOptions = includeNiftyOptions || optionsOnly, includeFutures = false, derivativesOnly = false, placeholder = 'Start typing an instrument' }: { accountId: number; value: string; onChange: (symbol: string) => void; onPick?: (symbol: string) => void; onExactMatch?: (instrument: InstrumentSuggestion | undefined) => void; listId: string; autoFocus?: boolean; includeNiftyOptions?: boolean; includeOptions?: boolean; includeFutures?: boolean; derivativesOnly?: boolean; optionsOnly?: boolean; placeholder?: string }) {
  const [open, setOpen] = useState(false)
  const [results, setResults] = useState<{ query: string; items: InstrumentSuggestion[] }>()
  const [error, setError] = useState<string | null>(null)
  const text = value.trim()
  const searchText = includeOptions && /^(NSE:)?NIFTY(?:50-INDEX| 50)$/.test(text) ? 'NIFTY' : text
  const query = useDebounced(searchText, 250)
  const matches = results?.query === searchText ? results.items : []
  useEffect(() => {
    if (!query) return
    const controller = new AbortController()
    searchInstruments(accountId, query, controller.signal, { includeOptions, ...(includeFutures ? { includeFutures: true } : {}) }).then((items) => {
      if (controller.signal.aborted) return
      const suggestions = items.filter((item) =>
        (!optionsOnly || (item.kind === 'option' && isNseOption(item.symbol))) &&
        (!derivativesOnly || item.kind === 'future' || item.kind === 'option') &&
        (!includeNiftyOptions || item.kind !== 'option' || item.ticker === 'NIFTY'))
      setResults({ query, items: suggestions })
      onExactMatch?.(suggestions.find((item) => item.symbol === query))
      setError(null)
    }).catch((err) => {
      if (controller.signal.aborted) return
      setResults({ query, items: [] })
      onExactMatch?.(undefined)
      setError(errorMessage(err))
    })
    return () => controller.abort()
  }, [accountId, query, includeNiftyOptions, includeOptions, includeFutures, derivativesOnly, optionsOnly, onExactMatch])

  return (
    <>
      <div className="dropdown">
        <input
          className="mono"
          style={{ width: '100%' }}
          value={value}
          onChange={(e) => {
            const next = e.target.value.toUpperCase()
            onChange(next)
            setOpen(true)
          }}
          onFocus={(e) => { if (includeOptions) e.currentTarget.select(); setOpen(true) }}
          onBlur={() => setOpen(false)}
          placeholder={placeholder}
          autoComplete="off"
          autoFocus={autoFocus}
          role="combobox"
          aria-expanded={open && matches.length > 0}
          aria-controls={listId}
          required
        />
        {open && matches.length > 0 && (
          <div className="dropdown-menu menu-list" id={listId} role="listbox" style={{ width: '100%' }}>
            {matches.map((candidate) => (
              <button
                key={candidate.symbol}
                type="button"
                className="menu-item"
                role="option"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  if (onPick) onPick(candidate.symbol)
                  else onChange(candidate.symbol)
                  onExactMatch?.(candidate)
                  setOpen(false)
                }}
              >
                <span className="grow" style={{ textAlign: 'left' }}>
                  <span className="mono">{candidate.ticker}</span>
                  <span className="tiny muted" style={{ display: 'block' }}>{candidate.name}</span>
                </span>
                <span className="tiny muted">{candidate.kind}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      {value.trim() && error && <span className="field-note" style={{ color: 'var(--loss)' }}>{error}</span>}
    </>
  )
}
