import { useEffect, useState } from 'react'
import { errorMessage } from '../api/client'
import type { InstrumentSuggestion } from '../api/types'
import { searchInstruments } from '../strategies'
import { useDebounced } from './ui'

/** A symbol field that suggests the account broker's instruments as the user types.
 *  `onPick` (when given) handles a picked suggestion instead of `onChange`. */
export function InstrumentInput({ accountId, value, onChange, onPick, listId, autoFocus, includeNiftyOptions = false, includeOptions = includeNiftyOptions, placeholder = 'Start typing an instrument' }: { accountId: number; value: string; onChange: (symbol: string) => void; onPick?: (symbol: string) => void; listId: string; autoFocus?: boolean; includeNiftyOptions?: boolean; includeOptions?: boolean; placeholder?: string }) {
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
    searchInstruments(accountId, query, controller.signal, { includeOptions }).then((items) => {
      if (controller.signal.aborted) return
      setResults({ query, items: includeNiftyOptions
        ? items.filter((item) => item.kind !== 'option' || item.ticker === 'NIFTY') : items })
      setError(null)
    }).catch((err) => {
      if (controller.signal.aborted) return
      setResults({ query, items: [] })
      setError(errorMessage(err))
    })
    return () => controller.abort()
  }, [accountId, query, includeNiftyOptions, includeOptions])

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
