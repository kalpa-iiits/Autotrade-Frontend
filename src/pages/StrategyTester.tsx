import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { brokerTitle, needsLogin } from '../accounts'
import type { Account, BacktestReference, BacktestTrade, CatalogStrategy, InstrumentSuggestion, Performance, StrategyParameters, TesterStats } from '../api/types'
import { Icon } from '../components/icons'
import { TesterChart, type TesterSeries } from '../components/TesterChart'
import { readParameter, STRATEGY_PARAMETERS, StrategyParameterField, supportsParameter, type ParameterField } from '../components/StrategyParameterFields'
import { Empty, ErrorBox, Note, Seg, fmtCompact, fmtDate, fmtMoney, fmtNum, fmtQty, fmtTime, shortSymbol, useDebounced, useLoad } from '../components/ui'
import { DEFAULT_CAPITAL, DEFAULT_RANGE, DEFAULT_SIZE_PCT, RANGE_PRESETS, loadMatrix, loadOptionExpiries, loadPerformance, presetRange, readTradeUnits, searchInstruments, testSymbol, testTimeframe, type DateRange, type OptionReplay, type RangePreset } from '../strategies'

type View = 'overview' | 'summary' | 'trades'
const DEFAULT_REFERENCES: readonly BacktestReference[] = ['ema', 'vwap']

function hasOptionsReplay(s: CatalogStrategy) {
  return s.backtest_option_shorts || s.backtest_option_pair || s.backtest_weekly_options
}

function timeframeLabel(timeframe: string) {
  return timeframe === '60m' ? '1h' : timeframe
}

/** Settings of the tester, kept in the URL so a link reopens the same report. */
function useTesterParams(s: CatalogStrategy, account: Account) {
  const [params, setParams] = useSearchParams()
  const defaultMarket = s.backtest_default_market ?? 'spot'
  const mode = hasOptionsReplay(s) && (params.get('market') ?? defaultMarket) === 'options' ? 'options' : 'spot'
  const fixedSymbol = (mode === 'options' ? s.backtest_option_symbol : null) ?? s.backtest_symbol
  const defaultRange = mode === 'options' ? s.backtest_weekly_options ? '1M' : '1W'
    : testTimeframe(s) === '5s' ? '1W' : s.backtest_spot_five_second ? '1M' : DEFAULT_RANGE
  const preset = (params.get('range') ?? (params.get('start') ? 'custom' : defaultRange)) as RangePreset | 'custom'
  const fallback = presetRange(defaultRange)
  const range: DateRange =
    preset === 'custom' ? { start: params.get('start') ?? fallback.start, end: params.get('end') ?? fallback.end } : presetRange(preset in RANGE_PRESETS ? preset : defaultRange)
  const defaultCapital = s.backtest_initial_capital ?? DEFAULT_CAPITAL
  const capital = Number(params.get('capital')) > 0 ? Number(params.get('capital')) : defaultCapital
  const size = Number(params.get('size'))
  const qty = readTradeUnits(params.get('qty'))
  const lots = Number(params.get('lots'))
  const referenceQuery = params.get('ref')
  const timeframes = s.backtest_timeframes ?? s.timeframes
  const requestedTimeframe = params.get('tf') ?? ''
  const references = s.backtest_references ?? DEFAULT_REFERENCES
  const selectedReference = references.find((candidate) => candidate === referenceQuery)
  const reference = s.backtest_reference
    ? selectedReference ?? s.backtest_reference
    : undefined
  const parameters: StrategyParameters = {}
  for (const field of STRATEGY_PARAMETERS) {
    if (field.key === 'ema_length' && reference === 'vwap') continue
    const initial = s[field.key]
    if (supportsParameter(field, initial)) parameters[field.key] = readParameter(field, params.get(field.query)) ?? initial
  }
  return {
    mode,
    defaultMarket,
    defaultRange,
    expiry: params.get('expiry'),
    lots: Number.isSafeInteger(lots) && lots > 0 ? lots : 1,
    fixedSymbol,
    symbol: (!fixedSymbol && params.get('symbol')) || testSymbol(account, { backtest_symbol: fixedSymbol }),
    timeframe: timeframes.includes(requestedTimeframe) ? requestedTimeframe : testTimeframe(s),
    timeframes,
    preset,
    range,
    capital,
    reference,
    references,
    parameters,
    parameterKey: JSON.stringify({ reference, ...parameters }),
    sizePct: size > 0 && size <= 100 ? size : DEFAULT_SIZE_PCT,
    /** Fixed units per entry, or null to size from sizePct of the equity. */
    fixedQty: s.backtest_quantity_locked ? s.backtest_fixed_quantity
      : qty ?? (!s.backtest_fixed_size_only && params.get('sizing') === 'pct' ? null : s.backtest_fixed_quantity),
    view: (['overview', 'summary', 'trades'].includes(params.get('view') ?? '') ? params.get('view') : 'overview') as View,
    set(next: Record<string, string | null>) {
      const p = new URLSearchParams(params)
      for (const [k, v] of Object.entries(next)) {
        if (v === null) p.delete(k)
        else p.set(k, v)
      }
      setParams(p, { replace: true })
    },
  }
}

function replaySettings(t: ReturnType<typeof useTesterParams>, options?: OptionReplay) {
  if (t.reference) return { ...options, ...t.parameters, backtest_reference: t.reference }
  return Object.keys(t.parameters).length ? { ...options, ...t.parameters } : options
}

export default function StrategyTester({ s, account }: { s: CatalogStrategy; account: Account }) {
  const t = useTesterParams(s, account)
  const optionsMode = t.mode === 'options'
  const dateBasedExpiry = optionsMode && Boolean(s.backtest_option_symbol)
  const pairReplay = Boolean(s.backtest_option_pair) || dateBasedExpiry
  const weeklyReplay = Boolean(s.backtest_weekly_options) && (!dateBasedExpiry || !t.expiry)
  const spotSeconds = !optionsMode && s.backtest_spot_five_second
  const nativeSeconds = !optionsMode && s.backtest_native_five_second && t.timeframe === '5s'
  const secondsBasedEma = s.backtest_spot_five_second && s.default_timeframe === '5s'
  const archivedSeconds = nativeSeconds || (s.backtest_spot_five_second && (secondsBasedEma || t.timeframe === '5s'))
  const blocked = needsLogin(account) && !archivedSeconds
  const secondsReplay = Boolean(archivedSeconds || spotSeconds || (optionsMode && weeklyReplay && !pairReplay))
  const optionNote = s.backtest_option_note ?? (pairReplay
    ? 'Each selected contract trades on its own historical premium candles.'
    : 'NIFTY spot signals priced with historical option premiums.')
  const canLoadOptions = optionsMode && (dateBasedExpiry || !weeklyReplay) && !blocked
  const asOf = dateBasedExpiry ? t.range.start : undefined
  const chainKey = `${account.id}:${t.symbol}:${asOf ?? ''}`
  const chain = useLoad(
    async () => canLoadOptions ? { key: chainKey, expiries: await loadOptionExpiries(account.id, t.symbol, asOf) } : undefined,
    [canLoadOptions, chainKey],
  )
  const expiries = chain.data?.key === chainKey ? chain.data.expiries : undefined
  const expiry = dateBasedExpiry ? t.expiry
    : t.expiry && expiries?.includes(t.expiry) ? t.expiry : expiries?.[0]
  const options: OptionReplay | undefined = !optionsMode ? undefined : weeklyReplay
    ? { option_lots: t.lots }
    : expiry && expiries?.includes(expiry) ? { option_expiry: expiry, option_lots: t.lots } : undefined
  const ready = !blocked && t.parameters.reference_price !== null && (!optionsMode || options !== undefined)
  const perf = useLoad(
    () => (ready ? loadPerformance(s.key, account.id, t.symbol, t.timeframe, t.range, t.capital, t.sizePct, t.fixedQty,
      replaySettings(t, options)) : Promise.resolve(undefined)),
    [s.key, account.id, t.symbol, t.timeframe, t.range.start, t.range.end, t.capital, t.sizePct, t.fixedQty, ready, options?.option_expiry, options?.option_lots, t.parameterKey],
  )
  const d = ready && perf.data?.symbol === t.symbol && perf.data.timeframe === t.timeframe && (!optionsMode || !perf.error) &&
    Boolean(perf.data.option_lots) === optionsMode &&
    (perf.data.option_expiry ?? undefined) === options?.option_expiry &&
    (!t.reference || perf.data.backtest_reference === t.reference) &&
    STRATEGY_PARAMETERS.every(({ key }) => t.parameters[key] == null || perf.data?.[key] === t.parameters[key]) ? perf.data : undefined
  const candleDescription = archivedSeconds && !optionsMode ? 'five-second' : secondsReplay ? (optionsMode ? 'five-second option' : 'five-second index')
    : optionsMode && pairReplay ? 'one-minute option' : 'one-minute'

  return (
    <section className="card tester" id="performance">
      <header className="tester-head">
        <h2>Backtest data</h2>
        <span className="small muted">{optionsMode ? optionNote : secondsBasedEma
          ? `Signals use completed ${t.timeframe} candles. Simulated fills use recorded five-second prices.`
          : nativeSeconds ? 'Entries and exits replay the selected instrument’s five-second prices.'
          : spotSeconds ? 'One-minute signals and simulated fills from observed five-second NIFTY 50 index prices.'
          : `Simulated fills on the broker’s historical ${t.timeframe} candles.`}</span>
      </header>
      <div className="tester-bar">
        <div className="seg icon-seg" role="group" aria-label="View">
          {([['overview', 'Overview'], ['summary', 'Performance summary'], ['trades', 'List of trades']] as const).map(([v, label]) => (
            <button key={v} className={t.view === v ? 'on' : ''} aria-pressed={t.view === v} onClick={() => t.set({ view: v === 'overview' ? null : v })}>
              {label}
            </button>
          ))}
        </div>
        {hasOptionsReplay(s) && <Seg label="Backtest market" value={t.mode}
          options={[{ value: 'spot', label: 'Spot' }, { value: 'options', label: 'Options' }]}
          onChange={(mode) => t.set({ market: mode === t.defaultMarket ? null : mode })} />}
        {t.reference && t.references.length > 1 && <Seg label="Reference line" value={t.reference}
          options={t.references.map((value) => ({ value, label: value.toUpperCase() }))}
          onChange={(reference) => t.set({ ref: reference === s.backtest_reference ? null : reference })} />}
        {t.fixedSymbol ? (
          <div className="tester-fixed-symbol" aria-label="Instrument">
            <Icon name="search" size={15} className="muted" /><span className="mono">{t.symbol}</span>
          </div>
        ) : (
          <SymbolPicker key={`${account.id}:${t.symbol}:${t.mode}`} account={account} symbol={t.symbol}
            includeDerivatives={!optionsMode} onPick={(symbol) => t.set({ symbol, expiry: null })} />
        )}
        {canLoadOptions && (
          <select aria-label="Option expiry" value={(dateBasedExpiry ? t.expiry : options?.option_expiry) ?? ''}
            onChange={(e) => t.set({ expiry: e.target.value || null })} disabled={!dateBasedExpiry && !expiries?.length}>
            {dateBasedExpiry
              ? <option value="">Auto · Upcoming expiry each week</option>
              : !options && <option value="" disabled>{chain.loading ? 'Loading expiries…' : 'Select expiry'}</option>}
            {dateBasedExpiry && t.expiry && !expiries?.includes(t.expiry) && <option value={t.expiry} disabled>
              {fmtDate(t.expiry)} expiry · {chain.loading ? 'Loading…' : 'Unavailable'}
            </option>}
            {expiries?.map((date) => <option key={date} value={date}>{fmtDate(date)} expiry</option>)}
          </select>
        )}
        <Dropdown label={<span className="mono">{timeframeLabel(t.timeframe)}</span>} icon="market" title="Timeframe">
          {(close) => (
            <div className="menu-list">
              {t.timeframes.map((tf) => (
                <button key={tf} className={`menu-item ${tf === t.timeframe ? 'active' : ''}`} onClick={() => { t.set({ tf }); close() }}>
                  <span className="mono grow">{timeframeLabel(tf)}</span>
                </button>
              ))}
            </div>
          )}
        </Dropdown>
        <RangePicker key={`${t.range.start}-${t.range.end}`} preset={t.preset} range={t.range} onPick={(preset, range) => {
          const dates = preset === 'custom' ? { range: null, start: range.start, end: range.end }
            : { range: preset === t.defaultRange ? null : preset, start: null, end: null }
          t.set(dateBasedExpiry ? { ...dates, expiry: null } : dates)
        }} />
        <CapitalPicker
          key={`${t.mode}-${t.capital}-${t.sizePct}-${optionsMode ? t.lots : t.fixedQty}`}
          capital={t.capital}
          sizePct={t.sizePct}
          fixedQty={optionsMode ? t.lots : t.fixedQty}
          lotSizing={optionsMode}
          quantityLocked={!optionsMode && Boolean(s.backtest_quantity_locked)}
          fixedSizeOnly={!optionsMode && Boolean(s.backtest_fixed_size_only)}
          onPick={(c, size, qty) => {
            const capital = c === (s.backtest_initial_capital ?? DEFAULT_CAPITAL) ? null : String(c)
            t.set(optionsMode ? { capital, lots: qty === 1 ? null : String(qty) } : {
              capital,
              size: size === DEFAULT_SIZE_PCT ? null : String(size),
              qty: qty === null || qty === s.backtest_fixed_quantity ? null : String(qty),
              sizing: qty === null && s.backtest_fixed_quantity ? 'pct' : null,
            })
          }}
        />
        {STRATEGY_PARAMETERS.map((field) => {
          const value = t.parameters[field.key]
          return value === undefined ? null : <ParameterPicker key={`${field.key}-${value}`} field={field} value={value}
            onPick={(next) => t.set({ [field.query]: next === s[field.key] ? null : String(next) })} />
        })}
        {perf.loading && d && <span className="small muted">Updating…</span>}
      </div>

      {!optionsMode && s.backtest_note && <Note tone="warn">{s.backtest_note}</Note>}
      {blocked && <Note tone="warn">Log in to {brokerTitle(account.broker)} on the Accounts page to load its price history for the tester.</Note>}
      {archivedSeconds && !optionsMode &&
        <Note>The tester uses saved five-second prices for the selected instrument and additional history from FYERS when connected.</Note>}
      {account.broker === 'paper' && !secondsReplay && !(optionsMode && weeklyReplay) &&
        <Note tone="warn">{dateBasedExpiry
          ? 'The tester uses archived option history where available and Zerodha for other listed contracts.'
          : 'The paper tester uses historical prices from your connected Zerodha account.'}</Note>}
      {canLoadOptions && <ErrorBox error={chain.error} />}
      {canLoadOptions && !chain.loading && expiries?.length === 0 && <Note tone="warn">The broker has no listed option expiries for {shortSymbol(t.symbol)}.</Note>}
      {ready && <ErrorBox error={perf.error} />}
      {perf.loading && !d && ready && (
        <div className="tester-loading muted small">
          {optionsMode
            ? weeklyReplay ? secondsReplay ? 'Loading traded five-second CE and PE history…' : 'Loading CE and PE history across expiries…'
            : pairReplay ? `Loading the selected CE and PE premium history from ${account.broker === 'paper' ? 'Zerodha' : brokerTitle(account.broker)}…`
              : `Loading ${shortSymbol(t.symbol)} spot and option history from ${brokerTitle(account.broker)}…`
            : spotSeconds || nativeSeconds ? `Loading five-second prices for ${shortSymbol(t.symbol)}…`
            : `Pulling 1-minute history for ${shortSymbol(t.symbol)} from ${account.broker === 'paper' ? 'the paper broker' : brokerTitle(account.broker)} and running the strategy on ${t.timeframe}…`}
        </div>
      )}

      {d && (
        <div className="stack" style={{ opacity: perf.loading ? 0.55 : 1, transition: 'opacity .15s' }}>
          {/* a few days' slack: the range may start on a weekend or holiday */}
          {!secondsReplay && !(optionsMode && weeklyReplay) && new Date(d.data_from).getTime() > new Date(`${d.start}T00:00:00+05:30`).getTime() + 5 * 86_400_000 && (
            <Note tone="warn">The broker’s 1-minute history for {shortSymbol(d.symbol)} starts {fmtDate(d.data_from)}, so the test begins there.</Note>
          )}
          <KeyStats d={d} />
          {t.view === 'overview' && <Overview key={t.mode} d={d} s={s} account={account} t={t} options={options} />}
          {t.view === 'summary' && <Summary d={d} />}
          {t.view === 'trades' && <Trades d={d} />}
          <div className="tiny muted">
            {shortSymbol(d.symbol)} · {d.timeframe} · {fmtDate(d.data_from)} – {fmtDate(d.data_to)} · {fmtQty(d.candles)} {candleDescription} candles · ₹{fmtQty(d.capital)} capital, {d.option_lots ? `${fmtQty(d.option_lots)} lot${d.option_lots === 1 ? '' : 's'} per trade` : d.fixed_quantity ? `${fmtQty(d.fixed_quantity)} units per trade` : `${d.size_pct}% of equity per trade`}
            {d.commission_per_unit && pnlLabel(d) === 'Net P&L' ? ` · ₹${fmtNum(d.commission_per_unit)} per unit per order` : ''}
            {d.blocked_signals ? ` · ${d.blocked_signals} signals blocked by risk limits` : ''}. {d.assumptions.join('. ')}. Past results don’t guarantee future returns.
          </div>
        </div>
      )}
    </section>
  )
}

// ---------- toolbar ----------

function Dropdown({ label, icon, title, children }: { label: ReactNode; icon?: 'market' | 'orders' | 'trades'; title: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div className="dropdown" ref={ref}>
      <button className="ghost bar-btn" onClick={() => setOpen(!open)} aria-expanded={open} title={title}>
        {icon && <Icon name={icon} size={15} />}
        {label}
        <Icon name="chevrons" size={12} className="muted" />
      </button>
      {open && <div className="dropdown-menu">{children(() => setOpen(false))}</div>}
    </div>
  )
}

function RangePicker({ preset, range, onPick }: { preset: RangePreset | 'custom'; range: DateRange; onPick: (p: RangePreset | 'custom', r: DateRange) => void }) {
  const [start, setStart] = useState(range.start)
  const [end, setEnd] = useState(range.end)
  return (
    <Dropdown title="Date range" icon="orders" label={<span>{fmtDate(range.start)} — {fmtDate(range.end)}</span>}>
      {(close) => (
        <div className="menu-list" style={{ width: 280 }}>
          {(Object.keys(RANGE_PRESETS) as RangePreset[]).map((p) => (
            <button key={p} className={`menu-item ${preset === p ? 'active' : ''}`} onClick={() => { onPick(p, presetRange(p)); close() }}>
              <span className="grow">{RANGE_PRESETS[p].label}</span>
              <span className="mono tiny muted">{p}</span>
            </button>
          ))}
          <form
            className="stack tight"
            style={{ padding: '10px 10px 6px', borderTop: '1px solid var(--border)', marginTop: 4 }}
            onSubmit={(e) => {
              e.preventDefault()
              onPick('custom', { start, end })
              close()
            }}
          >
            <div className="caps tiny">Custom range</div>
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} aria-label="From" required />
              <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} aria-label="To" required />
            </div>
            <button type="submit" className="primary sm">Apply</button>
          </form>
        </div>
      )}
    </Dropdown>
  )
}

function CapitalPicker({ capital, sizePct, fixedQty, lotSizing, quantityLocked, fixedSizeOnly, onPick }: { capital: number; sizePct: number; fixedQty: number | null; lotSizing: boolean; quantityLocked: boolean; fixedSizeOnly: boolean; onPick: (c: number, sizePct: number, fixedQty: number | null) => void }) {
  const [value, setValue] = useState(String(capital))
  const [mode, setMode] = useState<'pct' | 'fixed'>(fixedQty ? 'fixed' : 'pct')
  const [size, setSize] = useState(String(sizePct))
  const [qty, setQty] = useState(String(fixedQty ?? ''))
  const unit = lotSizing ? 'lot' : 'unit'
  return (
    <Dropdown
      title="Initial capital and order size"
      label={<span><span className="muted">₹</span> {fmtCompact(capital).replace('₹', '')} <span className="tiny muted">INR · {fixedQty ? `${fmtQty(fixedQty)} ${unit}${fixedQty === 1 ? '' : 's'} per trade` : `${sizePct}% of equity`}</span></span>}
    >
      {(close) => (
        <form
          className="stack tight"
          style={{ padding: 10, width: 260 }}
          onSubmit={(e) => {
            e.preventDefault()
            const s = Number(size)
            const q = Math.floor(Number(qty))
            if (Number(value) > 0 && (mode === 'pct' || (Number.isSafeInteger(q) && q > 0))) {
              onPick(Number(value), s > 0 && s <= 100 ? s : DEFAULT_SIZE_PCT, mode === 'fixed' ? q : null)
              close()
            }
          }}
        >
          <div className="caps tiny">Initial capital (₹)</div>
          <input className="mono" aria-label="Initial capital" inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))} autoFocus />
          <div className="row" style={{ gap: 6 }}>
            {[100_000, 500_000, 1_000_000, 2_500_000].map((v) => (
              <button key={v} type="button" className="sm" onClick={() => setValue(String(v))}>{fmtCompact(v)}</button>
            ))}
          </div>
          <div className="caps tiny" style={{ marginTop: 6 }}>Order size</div>
          {!lotSizing && !quantityLocked && !fixedSizeOnly && <Seg label="Order size" value={mode} onChange={setMode} options={[{ value: 'pct', label: '% of capital' }, { value: 'fixed', label: 'Fixed quantity' }]} />}
          {quantityLocked ? <span className="small">{fixedQty} fixed {fixedQty === 1 ? 'unit' : 'units'} per trade</span> : mode === 'fixed' ? <>
            <input className="mono" inputMode="numeric" aria-label={lotSizing ? 'Lots per trade' : 'Units per trade'} placeholder={lotSizing ? 'Lots per trade' : 'Units per trade'} value={qty} onChange={(e) => setQty(e.target.value.replace(/\D/g, ''))} />
            <div className="tiny muted">{lotSizing ? 'Quantity uses the broker’s lot size for the selected contract.' : 'Every entry trades exactly this many units, whatever the price — like TradingView’s “Contracts”.'}</div>
          </> : <>
            <input className="mono" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value.replace(/[^\d.]/g, ''))} />
            <div className="row" style={{ gap: 6 }}>
              {[10, 25, 50, 100].map((v) => (
                <button key={v} type="button" className="sm" onClick={() => setSize(String(v))}>{v}%</button>
              ))}
            </div>
            <div className="tiny muted">Each entry buys as many units as this share of the current equity (capital plus closed P&amp;L) pays for, so results compound.</div>
          </>}
          <button type="submit" className="primary sm">Apply</button>
        </form>
      )}
    </Dropdown>
  )
}

function ParameterPicker({ value, field, onPick }: {
  value: number | null; field: ParameterField; onPick: (value: number) => void
}) {
  const [draft, setDraft] = useState(String(value ?? ''))
  const target = readParameter(field, draft)
  return (
    <Dropdown label={value === null ? `Set ${field.title.toLowerCase()}` : field.summary(value)} icon="trades" title={field.title}>
      {(close) => (
        <form className="stack tight" style={{ padding: 10, width: 230 }} onSubmit={(event) => {
          event.preventDefault()
          if (target != null) {
            onPick(target)
            close()
          }
        }}>
          <StrategyParameterField field={field} value={draft} onChange={setDraft} />
          <button type="submit" className="primary sm" disabled={target == null}>Apply</button>
        </form>
      )}
    </Dropdown>
  )
}

function SymbolPicker({ account, symbol, includeDerivatives, onPick }: {
  account: Account; symbol: string; includeDerivatives: boolean; onPick: (s: string) => void
}) {
  const [draft, setDraft] = useState(symbol)
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const [results, setResults] = useState<{ query: string; items: InstrumentSuggestion[] }>()
  const listId = useId()
  const editing = draft.trim() !== symbol
  const searchText = editing ? draft.trim() : includeDerivatives && symbol === testSymbol(account) ? 'NIFTY' : ''
  const query = useDebounced(searchText, 250)
  useEffect(() => {
    if (!open || !query) return
    const controller = new AbortController()
    searchInstruments(account.id, query, controller.signal, {
      includeOptions: includeDerivatives,
      includeFutures: includeDerivatives,
    })
      .then((items) => {
        if (!controller.signal.aborted) setResults({ query, items })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResults({ query, items: [] })
      })
    return () => controller.abort()
  }, [account.id, query, includeDerivatives, open])

  const suggestions = open && results?.query === searchText ? results.items : []
  const expanded = suggestions.length > 0
  const activeId = expanded && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId])
  function pick(value: string) {
    setDraft(value)
    setOpen(false)
    setActiveIndex(-1)
    if (value && value !== symbol) onPick(value)
  }
  function handleKeyDown(event: ReactKeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!expanded) return
      event.preventDefault()
      const lastIndex = suggestions.length - 1
      setActiveIndex((index) => event.key === 'ArrowDown' ? Math.min(index + 1, lastIndex) : index <= 0 ? lastIndex : index - 1)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (editing || activeIndex >= 0) pick(suggestions[Math.max(activeIndex, 0)]?.symbol ?? draft.trim())
    } else if (event.key === 'Escape') {
      setOpen(false)
      setActiveIndex(-1)
    }
  }
  return (
    <div className="input-wrap symbol-input">
      <Icon name="search" size={14} />
      <input className="mono" value={draft} aria-label="Instrument" role="combobox" autoComplete="off"
        placeholder={includeDerivatives ? 'Search spot, options or futures' : 'Search underlying'}
        aria-autocomplete="list" aria-controls={listId} aria-expanded={expanded}
        aria-activedescendant={activeId}
        onChange={(event) => { setDraft(event.target.value); setActiveIndex(-1); setOpen(true) }}
        onFocus={(event) => { event.currentTarget.select(); setOpen(true) }}
        onBlur={() => { setOpen(false); setActiveIndex(-1) }} onKeyDown={handleKeyDown} />
      <div id={listId} role="listbox" aria-label="Instrument suggestions" className="dropdown-menu symbol-suggestions" hidden={!expanded}>
        {suggestions.map((item, index) => (
          <button key={item.symbol} id={`${listId}-${index}`} type="button" role="option" tabIndex={-1}
            aria-selected={index === activeIndex} className={`menu-item${index === activeIndex ? ' active' : ''}`}
            onMouseDown={(event) => event.preventDefault()} onClick={() => pick(item.symbol)}>
            <span className="grow">
              <span className="mono">{item.symbol}</span>
              <span className="tiny muted">{item.name}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

// ---------- key stats ----------

function Money({ v, sign, dec = true }: { v: number | null | undefined; sign?: boolean; dec?: boolean }) {
  if (v === null || v === undefined) return <>—</>
  const abs = Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: dec ? 2 : 0 })
  return <>{v < 0 ? '−' : sign && v > 0 ? '+' : ''}{abs}<span className="ccy">INR</span></>
}

const pct = (v: number | null | undefined, sign = false) => (v === null || v === undefined ? '—' : `${sign && v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(2)}%`)

const pnlLabel = (d: Performance) => (d.pnl_basis ?? (d.commission_per_unit ? 'net' : 'gross')) === 'net' ? 'Net P&L' : 'Gross P&L'

function KeyStats({ d }: { d: Performance }) {
  const st = d.summary.all
  const tone = st.net_pnl > 0 ? 'pos' : st.net_pnl < 0 ? 'neg' : ''
  return (
    <div>
      <h3 className="tester-h">Key stats</h3>
      <div className="key-stats">
        <div>
          <div className="label">{pnlLabel(d)}</div>
          <div className={`value ${tone}`}><Money v={st.net_pnl} sign /> <span className="pct">{pct(st.net_pnl_pct, true)}</span></div>
        </div>
        <div>
          <div className="label">Max drawdown</div>
          <div className="value"><Money v={st.max_drawdown} /> <span className="pct">{pct(st.max_drawdown_pct)}</span></div>
        </div>
        <div>
          <div className="label">Profitable trades</div>
          <div className="value">{pct(st.win_rate)} <span className="pct">{st.wins}/{st.trades}</span></div>
        </div>
        <div>
          <div className="label">Profit factor</div>
          <div className={`value ${st.profit_factor === null ? '' : st.profit_factor >= 1 ? 'pos' : 'neg'}`}>{st.profit_factor?.toFixed(3) ?? '—'}</div>
        </div>
      </div>
    </div>
  )
}

// ---------- overview: the chart and the timeframe comparison ----------

const SERIES: { key: keyof TesterSeries; label: string }[] = [
  { key: 'pnl', label: 'Cumulative P&L' },
  { key: 'buyHold', label: 'Buy and hold' },
  { key: 'excursions', label: 'Trades excursions' },
  { key: 'drawdowns', label: 'Run-ups and drawdowns' },
]

function Overview({ d, s, account, t, options }: { d: Performance; s: CatalogStrategy; account: Account; t: ReturnType<typeof useTesterParams>; options?: OptionReplay }) {
  const [show, setShow] = useState<TesterSeries>({ pnl: true, buyHold: false, excursions: true, drawdowns: false })
  const bh = d.buy_hold.length ? d.buy_hold[d.buy_hold.length - 1].pnl : null
  return (
    <>
      <div>
        <div className="between perf-head" style={{ marginBottom: 8 }}>
          <h3 className="tester-h">Performance</h3>
          {bh !== null && <span className="small muted">Buy &amp; hold over the range: <span className={bh >= 0 ? 'pos' : 'neg'}>{fmtMoney(bh, { sign: true })}</span></span>}
        </div>
        <div className="tester-chart-wrap">
          <div className="legend">
            {SERIES.filter(({ key }) => key !== 'buyHold' || bh !== null).map(({ key, label }) => (
              <button key={key} className={`legend-item ${show[key] ? '' : 'off'} ${key}`} onClick={() => setShow((x) => ({ ...x, [key]: !x[key] }))} aria-pressed={show[key]}>
                <i />
                {key === 'pnl' ? `Cumulative ${pnlLabel(d)}` : label}
              </button>
            ))}
          </div>
          <TesterChart trades={d.trades} buyHold={d.buy_hold} start={d.start} end={d.end} show={show} pnlLabel={pnlLabel(d)} />
        </div>
      </div>
      {(!options || t.timeframes.length > 1) && <Compare s={s} account={account} t={t} pnlHeading={pnlLabel(d)} options={options} />}
    </>
  )
}

/** The same range on every timeframe, so the user sees where the strategy holds up. */
function Compare({ s, account, t, pnlHeading, options }: { s: CatalogStrategy; account: Account; t: ReturnType<typeof useTesterParams>; pnlHeading: string; options?: OptionReplay }) {
  const [asked, setAsked] = useState(false)
  const m = useLoad(
    () => (asked ? loadMatrix(s.key, account.id, t.symbol, t.range, t.capital, t.sizePct, t.fixedQty,
      replaySettings(t, options)) : Promise.resolve(undefined)),
    [asked, s.key, account.id, t.symbol, t.range.start, t.range.end, t.capital, t.sizePct, t.fixedQty, options?.option_expiry, options?.option_lots, t.parameterKey],
  )
  return (
    <div className="inset" style={{ padding: 0 }}>
      <div className="between compare-head" style={{ padding: '14px 16px 8px' }}>
        <div>
          <div style={{ fontWeight: 600 }}>Compare timeframes</div>
          <div className="small muted" style={{ marginTop: 2 }}>The same {shortSymbol(t.symbol)} range on every timeframe. Click a row to open it.</div>
        </div>
        {!asked && <button className="sm" onClick={() => setAsked(true)}>Run on all {t.timeframes.length} timeframes</button>}
      </div>
      <ErrorBox error={m.error} />
      {asked && !m.data && !m.error && <div className="small muted" style={{ padding: '4px 16px 16px' }}>Backtesting {t.timeframes.map(timeframeLabel).join(', ')}…</div>}
      {m.data && (
        <div className="table-wrap">
          <table className="matrix">
            <thead>
              <tr>
                <th>Timeframe</th>
                <th className="num">{pnlHeading}</th>
                <th className="num">Max drawdown</th>
                <th className="num">Profitable</th>
                <th className="num">Trades</th>
                <th className="num">Profit factor</th>
              </tr>
            </thead>
            <tbody>
              {t.timeframes.map((tf) => {
                const c = m.data!.timeframes[tf]
                if (!c) {
                  const reason = m.data!.unavailable?.[tf]
                  return reason ? <tr key={tf}><td className="mono">{timeframeLabel(tf)}</td><td colSpan={5} className="muted">{reason}</td></tr> : null
                }
                return (
                  <tr key={tf} className={`cell ${tf === t.timeframe ? 'on' : ''}`} onClick={() => t.set({ tf })}>
                    <td className="mono">{timeframeLabel(tf)}</td>
                    <td className={`num ${c.net_pnl > 0 ? 'pos' : c.net_pnl < 0 ? 'neg' : ''}`}>{fmtMoney(c.net_pnl, { sign: true })}<div className="sub">{pct(c.net_pnl_pct, true)}</div></td>
                    <td className="num">{fmtMoney(c.max_drawdown)}<div className="sub">{pct(c.max_drawdown_pct)}</div></td>
                    <td className="num">{pct(c.win_rate)}<div className="sub">{c.wins}/{c.trades}</div></td>
                    <td className="num">{c.trades}</td>
                    <td className={`num ${c.profit_factor === null ? '' : c.profit_factor >= 1 ? 'pos' : 'neg'}`}>{c.profit_factor?.toFixed(3) ?? '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ---------- performance summary: all / long / short ----------

function fmtMinutes(m: number | null): string {
  if (m === null) return '—'
  if (m < 60) return `${Math.round(m)}m`
  if (m < 1440) return `${Math.floor(m / 60)}h ${Math.round(m % 60)}m`
  return `${Math.floor(m / 1440)}d ${Math.round((m % 1440) / 60)}h`
}

function Summary({ d }: { d: Performance }) {
  const cols = [d.summary.all, d.summary.long, d.summary.short]
  const money = (v: number | null, p?: number | null, sign = false) => (
    <>
      <span className={sign && v ? (v > 0 ? 'pos' : 'neg') : ''}><Money v={v} sign={sign} /></span>
      {p !== undefined && <div className="sub">{pct(p, sign)}</div>}
    </>
  )
  const rows: { label: string; cell: (st: TesterStats) => ReactNode }[] = [
    { label: pnlLabel(d), cell: (st) => money(st.net_pnl, st.net_pnl_pct, true) },
    { label: 'Gross profit', cell: (st) => money(st.gross_profit) },
    { label: 'Gross loss', cell: (st) => money(st.gross_loss ? -st.gross_loss : 0) },
    { label: 'Max run-up', cell: (st) => money(st.max_run_up, st.max_run_up_pct) },
    { label: 'Max drawdown', cell: (st) => money(st.max_drawdown, st.max_drawdown_pct) },
    { label: 'Profit factor', cell: (st) => st.profit_factor?.toFixed(3) ?? '—' },
    { label: 'Total trades', cell: (st) => st.trades },
    { label: 'Winning trades', cell: (st) => st.wins },
    { label: 'Losing trades', cell: (st) => st.losses },
    { label: 'Break-even trades', cell: (st) => st.trades - st.wins - st.losses },
    { label: 'Percent profitable', cell: (st) => pct(st.win_rate) },
    { label: 'Avg P&L per trade', cell: (st) => money(st.avg_trade, undefined, true) },
    { label: 'Avg winning trade', cell: (st) => money(st.avg_win) },
    { label: 'Avg losing trade', cell: (st) => money(st.avg_loss) },
    { label: 'Ratio avg win / avg loss', cell: (st) => st.ratio_avg_win_loss?.toFixed(3) ?? '—' },
    { label: 'Largest winning trade', cell: (st) => money(st.best) },
    { label: 'Largest losing trade', cell: (st) => money(st.worst) },
    { label: 'Avg holding time', cell: (st) => fmtMinutes(st.avg_hold_minutes) },
    { label: 'Longest losing streak', cell: (st) => st.max_consecutive_losses },
    { label: 'Days with a trade', cell: (st) => st.trading_days },
  ]
  return (
    <div>
      <h3 className="tester-h">Performance summary</h3>
      <div className="table-wrap tester-table">
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th className="num">All</th>
              <th className="num">Long</th>
              <th className="num">Short</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <td>{r.label}</td>
                {cols.map((st, i) => <td key={i} className="num">{st.trades || r.label === 'Total trades' ? r.cell(st) : '—'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---------- list of trades ----------

function csv(trades: BacktestTrade[], pnlHeading: string, includeContract: boolean): string {
  const includeAtm = trades.some((t) => t.option?.atm_strike != null)
  const head = ['Trade #', 'Type', 'Signal', 'Date/Time', includeContract ? 'Premium INR' : 'Price INR', 'Quantity', `${pnlHeading} INR`, `${pnlHeading} %`, 'Run-up INR', 'Drawdown INR', `Cumulative ${pnlHeading} INR`, ...(includeContract ? ['Option contract'] : []), ...(includeAtm ? ['Spot at entry', 'ATM strike', 'Option strike', 'Strike offset'] : [])]
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
  const rows = trades.flatMap((t) => {
    const option = t.option
    const details = includeContract ? [option?.symbol] : []
    const strikes = includeAtm ? [option?.spot_entry_price, option?.atm_strike, option?.strike,
      option?.atm_strike != null ? option.strike - option.atm_strike : null] : []
    const totals = [t.quantity, t.pnl, t.return_pct, t.run_up, t.drawdown, t.cum_pnl, ...details, ...strikes]
    return [
      [t.number, `Exit ${t.direction.toLowerCase()}`, t.exit_reason, t.exit_at, t.exit_price, ...totals],
      [t.number, `Entry ${t.direction.toLowerCase()}`, t.entry_reason, t.entry_at, t.entry_price, ...totals],
    ]
  })
  return [head, ...rows].map((r) => r.map(q).join(',')).join('\n')
}

function OptionTradeContract({ option }: { option: BacktestTrade['option'] }) {
  if (!option) return null
  if (option.atm_strike == null) return option.symbol
  const offset = option.strike - option.atm_strike
  return <>
    <div>{fmtQty(option.strike)} {option.kind} · ATM {offset >= 0 ? '+' : '−'}{fmtQty(Math.abs(offset))}</div>
    <div className="sub">ATM {fmtQty(option.atm_strike)}{option.spot_entry_price != null && ` · Spot ${fmtNum(option.spot_entry_price)}`}</div>
    <div className="sub">{option.symbol}</div>
  </>
}

function Trades({ d }: { d: Performance }) {
  const [newestFirst, setNewestFirst] = useState(true)
  const [limit, setLimit] = useState(50)
  const ordered = useMemo(() => (newestFirst ? [...d.trades].reverse() : d.trades), [d.trades, newestFirst])
  const shown = ordered.slice(0, limit)

  function download() {
    const url = URL.createObjectURL(new Blob([csv(d.trades, pnlLabel(d), !!d.option_lots)], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    const market = d.option_lots ? `_options${d.option_expiry ? `_${d.option_expiry}` : ''}` : ''
    a.download = `${d.deployment_key}${market}_${shortSymbol(d.symbol)}_${d.timeframe}_${d.start}_${d.end}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div>
      <div className="between" style={{ marginBottom: 8 }}>
        <h3 className="tester-h">List of trades</h3>
        <button className="sm" onClick={download} disabled={!d.trades.length} title="Download as CSV">
          <Icon name="download" size={14} /> CSV
        </button>
      </div>
      {!d.trades.length ? (
        <Empty>No trades in this range.</Empty>
      ) : (
        <div className="table-wrap tester-table trade-list">
          <table>
            <thead>
              <tr>
                <th>
                  <button className="link" onClick={() => setNewestFirst(!newestFirst)} style={{ color: 'inherit' }}>
                    Trade # {newestFirst ? '↓' : '↑'}
                  </button>
                </th>
                <th>Type</th>
                {d.option_lots && <th>Contract</th>}
                <th>Date and time</th>
                <th>Signal</th>
                <th className="num">{d.option_lots ? 'Premium' : 'Price'}</th>
                <th className="num">Size</th>
                <th className="num">{pnlLabel(d)}</th>
                <th className="num">Run-up</th>
                <th className="num">Drawdown</th>
                <th className="num">Cumulative {pnlLabel(d)}</th>
              </tr>
            </thead>
            {shown.map((tr) => (
              <tbody key={tr.number} className="trade">
                <tr>
                  <td rowSpan={2} className="trade-no">
                    {tr.number} <span className={tr.direction === 'LONG' ? 'long' : 'short'}>{tr.direction === 'LONG' ? 'Long' : 'Short'}</span>
                  </td>
                  <td>Exit</td>
                  {d.option_lots && <td rowSpan={2} className="mono small"><OptionTradeContract option={tr.option} /></td>}
                  <td className="mono small">{fmtTime(tr.exit_at)}</td>
                  <td className="small muted signal" title={tr.exit_reason ?? ''}>{tr.exit_reason}</td>
                  <td className="num">{fmtNum(tr.exit_price)}</td>
                  <td rowSpan={2} className="num">{fmtQty(tr.quantity)}<div className="sub">{fmtCompact(tr.notional).replace('₹', '')} INR</div></td>
                  <td rowSpan={2} className={`num ${tr.pnl > 0 ? 'pos' : tr.pnl < 0 ? 'neg' : ''}`}><Money v={tr.pnl} sign /><div className="sub">{pct(tr.return_pct, true)}</div></td>
                  <td rowSpan={2} className="num"><Money v={tr.run_up} /></td>
                  <td rowSpan={2} className="num">{tr.drawdown ? <Money v={-tr.drawdown} /> : <Money v={0} />}</td>
                  <td rowSpan={2} className={`num ${tr.cum_pnl > 0 ? 'pos' : tr.cum_pnl < 0 ? 'neg' : ''}`}><Money v={tr.cum_pnl} sign /></td>
                </tr>
                <tr>
                  <td>Entry</td>
                  <td className="mono small">{fmtTime(tr.entry_at)}</td>
                  <td className="small muted signal" title={tr.entry_reason ?? ''}>{tr.entry_reason}</td>
                  <td className="num">{fmtNum(tr.entry_price)}</td>
                </tr>
              </tbody>
            ))}
          </table>
        </div>
      )}
      {ordered.length > shown.length && (
        <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button className="sm" onClick={() => setLimit(limit + 100)}>Show more ({ordered.length - shown.length} left)</button>
        </div>
      )}
    </div>
  )
}
