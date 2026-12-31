// Shared by the strategy list and a strategy's page: loading the catalog and the strategy tester.
import { api, unwrap } from './api/client'
import type { Account, BacktestReference, CatalogList, CatalogStrategy, Instance, InstrumentSuggestion, Performance, PerformanceMatrix, SizeMode, StrategiesList, StrategyParameters } from './api/types'
import { istDay } from './components/ui'

export const DEFAULT_CAPITAL = 500_000
export const EMA5_DEPLOYMENT = '5-ema'
export const NIFTY_GREEN_CANDLE_ARM = 'nifty-red-candle-short'
export const NIFTY_REFERENCE_BREAKOUT_LAUNCHER = 'nifty-reference-breakout-launcher'
export const OPEN_REFERENCE_DERIVATIVES_DEPLOYMENT = 'nifty-open-reference-futures-1pt'
const OPENING_OPTION_PAIR_DEPLOYMENT = 'nifty-open-reference-futures-1pt-tp50'

export function openingOptionPairName(key: string): string | undefined {
  return key === OPENING_OPTION_PAIR_DEPLOYMENT ? 'NIFTY 09:16 Crossover Arm' : undefined
}

export function isOpeningReferenceDerivatives(key: string): boolean {
  return key === OPEN_REFERENCE_DERIVATIVES_DEPLOYMENT || key === OPENING_OPTION_PAIR_DEPLOYMENT
}

export function catalogDeploymentKey(inst: Pick<Instance, 'deployment_key' | 'opening_option'>): string {
  if (inst.deployment_key === 'nifty-green-candle-option-arm') return NIFTY_GREEN_CANDLE_ARM
  if (!inst.opening_option) return inst.deployment_key
  return inst.opening_option.deployment_key ?? OPEN_REFERENCE_DERIVATIVES_DEPLOYMENT
}

export function openingQuantityValue(inst?: Instance): string {
  if (inst?.fixed_quantity != null) return String(inst.fixed_quantity)
  const lots = inst?.opening_option?.lots ?? 1
  return inst && lots > 1 ? String(lots * inst.lot_size) : ''
}

/** Order size, % of equity: each entry is sized from the capital (compounding), like TradingView. */
export const DEFAULT_SIZE_PCT = 100
export const DEFAULT_RANGE: RangePreset = '1Y'

export function readTradeUnits(value: string | null): number | null {
  const units = Number(value)
  return Number.isSafeInteger(units) && units > 0 ? units : null
}

/** What every strategy is tested on unless the user picks another instrument: NIFTY 50, in the broker's own spelling. */
export function testSymbol(account: Pick<Account, 'broker'>, strategy?: Pick<CatalogStrategy, 'backtest_symbol'>): string {
  const symbol = strategy?.backtest_symbol ?? 'NSE:NIFTY50-INDEX'
  return symbol === 'NSE:NIFTY50-INDEX' && account.broker === 'zerodha' ? 'NSE:NIFTY 50' : symbol
}

/** Start with the strategy's initial timeframe; the user can select any supported timeframe. */
export function testTimeframe(s: CatalogStrategy): string {
  return s.backtest_native_five_second ? '5s' : s.default_timeframe
}

export const RANGE_PRESETS = {
  '1W': { label: 'Last 7 days', days: 7 },
  '1M': { label: 'Last 30 days', days: 30 },
  '3M': { label: 'Last 90 days', days: 91 },
  '6M': { label: 'Last 6 months', days: 182 },
  '1Y': { label: 'Last 12 months', days: 365 },
  '2Y': { label: 'Last 2 years', days: 730 },
} as const
export type RangePreset = keyof typeof RANGE_PRESETS

export interface DateRange {
  /** IST days, YYYY-MM-DD. */
  start: string
  end: string
}

export function presetRange(p: RangePreset, now = new Date()): DateRange {
  const end = istDay(now)
  const start = istDay(new Date(new Date(`${end}T12:00:00+05:30`).getTime() - RANGE_PRESETS[p].days * 86_400_000))
  return { start, end }
}

async function paginated<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: 'include' })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: string } | null
    throw new Error(body?.detail || `Request failed (HTTP ${response.status})`)
  }
  return response.json() as Promise<T>
}

export function loadCatalog(page = 1, pageSize = 5) {
  return paginated<CatalogList>(`/api/strategies/catalog?page=${page}&page_size=${pageSize}`)
}

export function loadStrategies(accountId?: number, page = 1, pageSize = 5, status: 'all' | 'running' | 'stopped' = 'all') {
  const query = new URLSearchParams({ page: String(page), page_size: String(pageSize), status })
  if (accountId) query.set('account_id', String(accountId))
  return paginated<StrategiesList>(`/api/strategies?${query}`)
}

export async function searchInstruments(accountId: number, query: string, signal?: AbortSignal, { includeOptions = false, includeFutures = false } = {}): Promise<InstrumentSuggestion[]> {
  const params = new URLSearchParams({ account_id: String(accountId), q: query, limit: '12' })
  if (includeOptions) params.set('include_options', 'true')
  if (includeFutures) params.set('include_futures', 'true')
  const response = await fetch(`/api/strategies/instruments/search?${params}`, { credentials: 'include', signal })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { detail?: string } | null
    throw new Error(body?.detail || `Instrument search failed (HTTP ${response.status})`)
  }
  return response.json() as Promise<InstrumentSuggestion[]>
}

/** Backtest order size: `fixedQty` units per entry, or (null) `sizePct` of the equity. */
function sizing(sizePct: number, fixedQty: number | null) {
  return fixedQty ? { size_mode: 'fixed' as const, quantity: fixedQty, size_pct: sizePct } : { size_mode: 'pct' as const, size_pct: sizePct }
}

export function loadOptionExpiries(accountId: number, symbol: string, asOf?: string) {
  return unwrap<string[]>(api.GET('/api/strategies/option-expiries', {
    params: { query: { account_id: accountId, symbol, as_of: asOf } },
  }))
}

export type OptionReplay = { option_expiry?: string; option_lots: number }
export type ReplaySettings = Partial<OptionReplay> & StrategyParameters & { backtest_reference?: BacktestReference }

export function loadPerformance(key: string, accountId: number, symbol: string, timeframe: string, range: DateRange, capital = DEFAULT_CAPITAL, sizePct = DEFAULT_SIZE_PCT, fixedQty: number | null = null, settings?: ReplaySettings) {
  return unwrap<Performance>(
    api.GET('/api/strategies/catalog/{key}/performance', {
      params: { path: { key }, query: { account_id: accountId, symbol, timeframe, start: range.start, end: range.end, capital,
        ...(!settings?.option_lots ? sizing(sizePct, fixedQty) : {}), ...settings } },
    }),
  )
}

export function loadMatrix(key: string, accountId: number, symbol: string, range: DateRange, capital = DEFAULT_CAPITAL, sizePct = DEFAULT_SIZE_PCT, fixedQty: number | null = null, settings?: ReplaySettings) {
  return unwrap<PerformanceMatrix>(
    api.GET('/api/strategies/catalog/{key}/performance/matrix', {
      params: { path: { key }, query: { account_id: accountId, symbol, start: range.start, end: range.end, capital,
        ...(!settings?.option_lots ? sizing(sizePct, fixedQty) : {}), ...settings } },
    }),
  )
}

/** Position sizing being edited: inputs stay strings until submitted. */
export interface SizingDraft {
  mode: SizeMode
  qty: string
  capital: string
}

export function sizingDraft(i?: { size_mode: SizeMode; fixed_quantity: number | null; capital_per_trade: number | null }): SizingDraft {
  return { mode: i?.size_mode ?? 'fixed', qty: i?.fixed_quantity ? String(i.fixed_quantity) : '', capital: i?.capital_per_trade ? String(i.capital_per_trade) : '' }
}

/** The API fields for a draft. A blank fixed quantity means the strategy's default. */
export function sizingBody(d: SizingDraft) {
  return d.mode === 'capital'
    ? { size_mode: d.mode, capital_per_trade: Number(d.capital) || null }
    : { size_mode: d.mode, fixed_quantity: Math.floor(Number(d.qty)) || null }
}

export function sizingValid(d: SizingDraft): boolean {
  return d.mode === 'fixed' || Number(d.capital) > 0
}
