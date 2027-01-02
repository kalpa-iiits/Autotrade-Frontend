import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  createChart,
  type CandlestickData,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts'
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type PointerEvent, type Ref } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useCurrentAccount } from '../accounts'
import { api, unwrap } from '../api/client'
import type { Account, Candle } from '../api/types'
import { ArrowBbo } from '../components/ArrowBbo'
import { Sparkline } from '../components/charts'
import { Icon } from '../components/icons'
import { InstrumentInput } from '../components/InstrumentInput'
import { Page } from '../components/Page'
import { MarketPill } from '../components/StatusPills'
import { Card, Empty, ErrorBox, NeedAccount, Pill, Seg, fmtNum, fmtPct, istDay, shortSymbol, symbolKind, useLoad } from '../components/ui'
import { loadDayStats, useQuotes, type DayStats } from '../quotes'
import { useSummary } from '../summary'
import { currentPriceLine } from './CurrentPriceLine'
import { PriceRange, moveRange, rangeLabel, type CompleteMeasurement, type Measurement, type PriceAnchor, type RangeTarget } from './PriceRange'

// One watchlist per account: symbol formats differ by broker (Kite has no "-EQ").
const watchlistKey = (accountId: number) => `autotrade.watchlist.${accountId}`

function defaultWatchlist(broker: string): string[] {
  return broker === 'zerodha' ? ['NSE:SBIN', 'NSE:RELIANCE', 'NSE:INFY'] : ['NSE:SBIN-EQ', 'NSE:RELIANCE-EQ', 'NSE:INFY-EQ']
}

export function loadWatchlist(account: Pick<Account, 'id' | 'broker'>): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(watchlistKey(account.id)) ?? 'null') as unknown
    if (Array.isArray(saved) && saved.every((s) => typeof s === 'string')) return saved
  } catch {
    /* ignore */
  }
  return defaultWatchlist(account.broker)
}

export default function Market() {
  const account = useCurrentAccount()
  return account ? <AccountMarket key={account.id} account={account} /> : (
    <Page title="Market" band>
      <NeedAccount />
    </Page>
  )
}

function AccountMarket({ account }: { account: Account }) {
  const [params, setParams] = useSearchParams()
  const [watchlist, setWatchlist] = useState<string[]>(() => loadWatchlist(account))
  const [newSymbol, setNewSymbol] = useState('')
  const [selected, setSelected] = useState(() => params.get('symbol') ?? watchlist[0] ?? 'NSE:SBIN-EQ')
  const watched = useMemo(() => (watchlist.includes(selected) ? watchlist : [...watchlist, selected]), [watchlist, selected])
  const { quotes, state, error } = useQuotes(account.id, watched)
  // Day stats (change %, sparkline) need a history request each: load them for the selected
  // symbol only, not the whole watchlist at once (Fyers allows 5 requests a second).
  const [stats, setStats] = useState<Record<string, DayStats | null>>({})
  useEffect(() => {
    let current = true
    loadDayStats(account.id, selected)
      .then((day) => current && setStats((s) => ({ ...s, [selected]: day })))
      .catch(() => current && setStats((s) => ({ ...s, [selected]: null })))
    return () => { current = false }
  }, [account.id, selected])

  // Opened from search (?symbol=...): show it, then clean the URL.
  useEffect(() => {
    const s = params.get('symbol')
    if (!s) return
    // The query string is an external navigation input that must update local selection once.
    // oxlint-disable-next-line react/set-state-in-effect
    setSelected(s)
    setParams({}, { replace: true })
  }, [params, setParams])

  useEffect(() => {
    try {
      localStorage.setItem(watchlistKey(account.id), JSON.stringify(watchlist))
    } catch {
      /* ignore */
    }
  }, [watchlist, account.id])

  function add(symbol: string) {
    const sym = symbol.trim().toUpperCase()
    if (!sym) return
    if (!watchlist.includes(sym)) setWatchlist([...watchlist, sym])
    setSelected(sym)
    setNewSymbol('')
  }

  function remove(sym: string) {
    const next = watchlist.filter((s) => s !== sym)
    setWatchlist(next)
    if (sym === selected && next.length) setSelected(next[0])
  }

  const streaming = state === 'open'
  const source = account.broker === 'paper' ? 'Zerodha' : account.label
  return (
    <Page
      title="Market"
      sub={`Live prices from ${source}`}
      band
      actions={
        <>
          <Pill dot={streaming ? 'good' : state === 'connecting' ? 'warn' : 'bad'}>{streaming ? 'Streaming' : state === 'connecting' ? 'Connecting' : 'Offline'}</Pill>
          <MarketPill />
        </>
      }
    >
      <ErrorBox error={error} />
      <div className="side-left">
        <Card title="Watchlist" actions={<span className="small muted">{watchlist.length} symbols</span>} flush>
          <form onSubmit={(e: FormEvent) => { e.preventDefault(); add(newSymbol) }} style={{ padding: '0 14px 12px' }}>
            <div className="input-wrap">
              <Icon name="plus" size={15} />
              <InstrumentInput accountId={account.id} value={newSymbol} onChange={setNewSymbol} onPick={add} listId="market-add-symbol" placeholder="Add e.g. RELIANCE, INFY" />
            </div>
          </form>
          {watchlist.length === 0 && <Empty>Add a symbol to watch.</Empty>}
          {watchlist.map((sym) => {
            const q = quotes[sym]
            const day = stats[sym]
            const dir = q?.prev === undefined ? '' : q.ltp > q.prev ? 'up' : q.ltp < q.prev ? 'down' : ''
            const change = q && day?.prevClose ? ((q.ltp - day.prevClose) / day.prevClose) * 100 : null
            const spark = [...(day?.closes.slice(0, -1) ?? []), ...(q?.history ?? [])]
            return (
              <div key={sym} className={`watch-row ${sym === selected ? 'on' : ''}`} onClick={() => setSelected(sym)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setSelected(sym)} aria-pressed={sym === selected}>
                <div style={{ minWidth: 0 }}>
                  <div className="ellipsis" style={{ fontWeight: 500, fontSize: 13 }}>{shortSymbol(sym)}</div>
                  <div className="tiny muted">{symbolKind(sym)}</div>
                </div>
                <Sparkline values={spark.slice(-30)} />
                <div style={{ textAlign: 'right' }}>
                  <div className={`mono small tick ${dir}`} key={q?.at}>{fmtNum(q?.ltp)}</div>
                  <div className={`mono tiny ${change === null ? 'muted' : change >= 0 ? 'pos' : 'neg'}`}>
                    {change === null ? '—' : <>{change >= 0 ? '▲' : '▼'} {fmtPct(change)}</>}
                  </div>
                </div>
              </div>
            )
          })}
        </Card>

        <SymbolPanel account={account} symbol={selected} ltp={quotes[selected]?.ltp} day={stats[selected] ?? null} onRemove={watchlist.includes(selected) ? () => remove(selected) : undefined}
          bbo={account.broker === 'arrow' && <ArrowBbo quote={quotes[selected]} streaming={streaming} />} />
      </div>
    </Page>
  )
}

export const INTRADAY_TIMEFRAMES = ['1m', '3m', '5m', '10m', '15m', '30m', '1h'] as const
type Tf = typeof INTRADAY_TIMEFRAMES[number] | '1D' | '1W'
const TFS: Tf[] = ['1m', '5m', '15m', '1h', '1D', '1W']
// Minutes per bar (intraday, built from 1-minute candles) and days of history to load.
const TF_MIN: Partial<Record<Tf, number>> = { '1m': 1, '3m': 3, '5m': 5, '10m': 10, '15m': 15, '30m': 30, '1h': 60 }
const TF_DAYS: Record<Tf, number> = { '1m': 3, '3m': 5, '5m': 7, '10m': 10, '15m': 15, '30m': 30, '1h': 45, '1D': 365, '1W': 1000 }

function SymbolPanel({ account, symbol, ltp, day, onRemove, bbo }: { account: Account; symbol: string; ltp: number | undefined; day: DayStats | null; onRemove?: () => void; bbo?: React.ReactNode }) {
  const navigate = useNavigate()
  const { strategies } = useSummary()
  const [tf, setTf] = useState<Tf>('5m')
  const [smas, setSmas] = useState(true)
  const change = ltp !== undefined && day?.prevClose ? ltp - day.prevClose : null
  const on = (strategies.data?.strategies ?? []).filter((s) => s.symbol === symbol)
  const lo = Math.min(day?.low ?? Infinity, ltp ?? Infinity)
  const hi = Math.max(day?.high ?? -Infinity, ltp ?? -Infinity)
  const at = ltp !== undefined && hi > lo ? ((ltp - lo) / (hi - lo)) * 100 : 50

  return (
    <div className="stack">
      <section className="card">
        <div className="between quote-head" style={{ alignItems: 'flex-start' }}>
          <div>
            <div className="row">
              <h2 style={{ fontSize: 18 }}>{shortSymbol(symbol)}</h2>
              <Pill>{symbolKind(symbol)}</Pill>
              {onRemove && <button className="ghost sm" onClick={onRemove} title="Remove from watchlist">Remove</button>}
            </div>
            <div className="row" style={{ alignItems: 'baseline', marginTop: 6 }}>
              <span className="figure">{fmtNum(ltp ?? day?.closes.at(-1))}</span>
              {change !== null && (
                <span className={`mono small ${change >= 0 ? 'pos' : 'neg'}`}>
                  {change >= 0 ? '▲' : '▼'} {fmtPct((change / day!.prevClose!) * 100)} today
                </span>
              )}
            </div>
            {bbo}
          </div>
          <div className="row quote-actions">
            <button className="buy" style={{ minWidth: 72 }} onClick={() => navigate(`/orders?symbol=${encodeURIComponent(symbol)}&side=BUY`)}>Buy</button>
            <button className="sell" style={{ minWidth: 72 }} onClick={() => navigate(`/orders?symbol=${encodeURIComponent(symbol)}&side=SELL`)}>Sell</button>
          </div>
        </div>
        <div className="between chart-toolbar" style={{ margin: '16px 0 10px' }}>
          <Seg label="Timeframe" mono value={tf} onChange={setTf} options={TFS.map((t) => ({ value: t, label: t }))} />
          <div className="row small muted">
            {smas && (
              <>
                <span className="row" style={{ gap: 6 }}><i style={{ width: 12, height: 2, background: '#fbbf24', display: 'inline-block' }} /> SMA 20</span>
                <span className="row" style={{ gap: 6 }}><i style={{ width: 12, height: 2, background: '#7c93ff', display: 'inline-block' }} /> SMA 50</span>
              </>
            )}
            <button className="sm" aria-pressed={smas} onClick={() => setSmas(!smas)}>Indicators</button>
          </div>
        </div>
        <CandleChart accountId={account.id} symbol={symbol} tf={tf} smas={smas} lastPrice={ltp} />
      </section>

      <div className="grid-3 market-stats">
        <div className="card stat"><div className="caps">Open</div><div className="mono" style={{ fontSize: 16, marginTop: 6 }}>{fmtNum(day?.open)}</div></div>
        <div className="card stat"><div className="caps">Prev close</div><div className="mono" style={{ fontSize: 16, marginTop: 6 }}>{fmtNum(day?.prevClose)}</div></div>
        <div className="card stat">
          <div className="between"><span className="caps">Day range</span><span className="tiny muted">LTP marked</span></div>
          <div className="range-bar"><i style={{ left: `${Math.max(0, Math.min(100, at))}%` }} /></div>
          <div className="between mono small"><span>{isFinite(lo) ? fmtNum(lo) : '—'}</span><span>{isFinite(hi) ? fmtNum(hi) : '—'}</span></div>
        </div>
        <div className="card stat"><div className="caps">Volume</div><div className="mono" style={{ fontSize: 16, marginTop: 6 }}>{day?.volume ? fmtVolume(day.volume) : '—'}</div></div>
        <div className="card stat" style={{ gridColumn: 'span 2' }}>
          <div className="caps">Strategies on it</div>
          <div className="small" style={{ marginTop: 8 }}>
            {on.length ? on.map((s) => `${s.label} · ${s.status}`).join(', ') : <span className="muted">None on this account.</span>}
          </div>
        </div>
      </div>
    </div>
  )
}

function fmtVolume(v: number): string {
  if (v >= 1e7) return `${(v / 1e7).toFixed(2)} Cr`
  if (v >= 1e5) return `${(v / 1e5).toFixed(2)} L`
  return Math.round(v).toLocaleString('en-IN')
}

// The backend sends IST times; lightweight-charts shows UTC, so shift to display IST.
const IST_OFFSET = 5.5 * 3600
const SESSION_START = 9 * 3600 + 15 * 60

/** Bar start (IST-shifted seconds) for a time, for `tf`. Intraday bars count from 09:15. */
function bucket(sec: number, tf: Tf): number {
  const day = Math.floor(sec / 86400) * 86400
  if (tf === '1D') return day
  if (tf === '1W') {
    const weekday = (Math.floor(sec / 86400) + 3) % 7 // 0 = Monday (1970-01-01 was a Thursday)
    return day - weekday * 86400
  }
  const size = TF_MIN[tf]! * 60
  const open = day + SESSION_START
  return sec < open ? sec - (sec % size) : open + Math.floor((sec - open) / size) * size
}

export function candleBucket(timestamp: number, tf: Tf): UTCTimestamp {
  return bucket(Math.floor(timestamp / 1000) + IST_OFFSET, tf) as UTCTimestamp
}

interface Bar extends CandlestickData<UTCTimestamp> {
  volume: number
}

// A price the chart can draw: it crashes (blanking the page) on null / NaN.
const drawable = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)

export function aggregateCandles(candles: Candle[], tf: Tf): Bar[] {
  const out: Bar[] = []
  // Oldest first: the chart's production build doesn't check the order, and out-of-order bars
  // crash it while drawing ("Value is null"). Sorted, the bars below come out in order too.
  const sorted = candles
    .map((c) => ({ c, timestamp: Date.parse(c.time) }))
    .filter(({ timestamp }) => Number.isFinite(timestamp))
    .sort((a, b) => a.timestamp - b.timestamp)
  for (const { c, timestamp } of sorted) {
    if (![c.open, c.high, c.low, c.close].every(drawable)) continue  // e.g. an unfinished candle
    const volume = drawable(c.volume) ? c.volume : 0
    const t = candleBucket(timestamp, tf)
    const last = out[out.length - 1]
    if (last && last.time === t) {
      last.high = Math.max(last.high, c.high)
      last.low = Math.min(last.low, c.low)
      last.close = c.close
      last.volume += volume
    } else {
      out.push({ time: t, open: c.open, high: c.high, low: c.low, close: c.close, volume })
    }
  }
  return out
}

function sma(bars: Bar[], n: number) {
  const out: { time: UTCTimestamp; value: number }[] = []
  let sum = 0
  bars.forEach((b, i) => {
    sum += b.close
    if (i >= n) sum -= bars[i - n].close
    if (i >= n - 1) out.push({ time: b.time, value: sum / n })
  })
  return out
}

type Ema9 = Pick<Bar, 'high' | 'low' | 'close'>

export function nextEma9(bar: Ema9, previous?: Ema9): Ema9 {
  if (!previous) return { high: bar.high, low: bar.low, close: bar.close }
  return {
    high: previous.high + (bar.high - previous.high) * 0.2,
    low: previous.low + (bar.low - previous.low) * 0.2,
    close: previous.close + (bar.close - previous.close) * 0.2,
  }
}

const UP = '#34d399'
const DOWN = '#fb7185'

const EMA_HIGH_COLOR = '#fbbf24'
const EMA_LOW_COLOR = '#7c93ff'
const EMA_CLOSE_COLOR = '#ffffff'
const compactPrice = new Intl.NumberFormat('en-IN', { useGrouping: false, maximumFractionDigits: 2 })
const LIVE_RIGHT_MARGIN = 0.1

type MeasureGesture = {
  pointerId: number
  x: number
  y: number
  from: PriceAnchor
  dragged: boolean
  original: Measurement | null
  edit?: { range: CompleteMeasurement; target: RangeTarget }
}

export function CandleChart({ accountId, symbol, tf, smas = false, ema9 = false, emaVisibilityKey, compactPriceScale = false, showVolume = true, shortPriceLine = false, lastPrice, quoteAt, onCloseBelowEmaLow, checkCloseRef, liveButtonLabel, measureButtonLabel, tickSize, historicalCandles }: {
  accountId: number
  symbol: string
  tf: Tf
  smas?: boolean
  ema9?: boolean
  emaVisibilityKey?: string
  compactPriceScale?: boolean
  showVolume?: boolean
  shortPriceLine?: boolean
  lastPrice?: number
  quoteAt?: number
  onCloseBelowEmaLow?: (closedAt: number) => void
  checkCloseRef?: Ref<() => void>
  liveButtonLabel?: string
  measureButtonLabel?: string
  tickSize?: number | null
  historicalCandles?: Candle[]
}) {
  const el = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const series = useRef<{
    candles: ISeriesApi<'Candlestick'>
    volume?: ISeriesApi<'Histogram'>
    upper: ISeriesApi<'Line'>
    lower: ISeriesApi<'Line'>
    emaClose?: ISeriesApi<'Line'>
  } | null>(null)
  const [showEma, setShowEma] = useState(() => {
    try { return !emaVisibilityKey || localStorage.getItem(emaVisibilityKey) !== 'hidden' }
    catch { return true }
  })
  const [measuring, setMeasuring] = useState(false)
  const [measurement, setMeasurement] = useState<Measurement | null>(null)
  const [hoverAnchor, setHoverAnchor] = useState<PriceAnchor | null>(null)
  const [measureCursor, setMeasureCursor] = useState('crosshair')
  const priceStep = drawable(tickSize) && tickSize > 0 ? tickSize : undefined
  const ruler = useRef<PriceRange | null>(null)
  const gesture = useRef<MeasureGesture | null>(null)
  const lastBar = useRef<Bar | null>(null)
  const replayCount = useRef(0)
  const lastCheckedClose = useRef(0)
  const ema = useRef<{ previous?: Ema9; current?: Ema9 }>({})
  const intraday = TF_MIN[tf] !== undefined
  const barIntervalSeconds = (TF_MIN[tf] ?? 0) * 60

  const replay = historicalCandles !== undefined
  const candles = useLoad(() => {
    if (replay) return Promise.resolve(undefined)
    const end = new Date()
    const start = new Date(end.getTime() - TF_DAYS[tf] * 86_400_000)
    return unwrap<Candle[]>(
      api.GET('/api/accounts/{account_id}/market/candles', {
        params: { path: { account_id: accountId }, query: { symbol, resolution: intraday ? '1' : 'D', start: istDay(start), end: istDay(end) } },
      }),
    )
  }, [accountId, symbol, tf, replay])
  const chartCandles = replay ? historicalCandles : candles.data

  function toggleEma() {
    const visible = !showEma
    setShowEma(visible)
    if (emaVisibilityKey) {
      try { localStorage.setItem(emaVisibilityKey, visible ? 'visible' : 'hidden') }
      catch { /* The toggle still works for the current chart. */ }
    }
  }

  useEffect(() => {
    if (!el.current) return
    const c = createChart(el.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8691a3', fontFamily: compactPriceScale ? 'Arial, sans-serif' : 'Geist Mono, ui-monospace, monospace', fontSize: compactPriceScale ? 10 : 11 },
      localization: compactPriceScale ? {
        priceFormatter: compactPrice.format,
        tickmarksPriceFormatter: (prices: readonly number[]) => prices.map(compactPrice.format),
      } : undefined,
      grid: { vertLines: { visible: false }, horzLines: { color: '#1a202b' } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: '#2a3242' }, horzLine: { color: '#2a3242' } },
    })
    const candles = c.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
      priceLineVisible: !shortPriceLine,
    })
    if (shortPriceLine) candles.attachPrimitive(currentPriceLine(() => {
      const bar = lastBar.current
      return bar && { time: bar.time, price: bar.close, color: bar.close >= bar.open ? UP : DOWN }
    }))
    const volume = showVolume ? c.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false }) : undefined
    volume?.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } })
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: showVolume ? 0.24 : 0.06 } })
    const line = { lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false } as const
    const upper = c.addSeries(LineSeries, { ...line, color: EMA_HIGH_COLOR })
    const lower = c.addSeries(LineSeries, { ...line, color: EMA_LOW_COLOR })
    const emaClose = ema9 ? c.addSeries(LineSeries, { ...line, color: EMA_CLOSE_COLOR }) : undefined
    series.current = { candles, volume, upper, lower, emaClose }
    chart.current = c
    replayCount.current = 0
    return () => {
      c.remove()
      chart.current = null
      series.current = null
    }
  }, [compactPriceScale, showVolume, shortPriceLine, ema9])

  useEffect(() => {
    const visible = !ema9 || showEma
    series.current?.upper.applyOptions({ visible })
    series.current?.lower.applyOptions({ visible })
    series.current?.emaClose?.applyOptions({ visible })
  }, [ema9, showEma, compactPriceScale, showVolume, shortPriceLine])

  useEffect(() => {
    const candleSeries = series.current?.candles
    if (!measuring || !candleSeries) return
    const primitive = new PriceRange()
    ruler.current = primitive
    candleSeries.attachPrimitive(primitive)
    return () => {
      ruler.current = null
      gesture.current = null
      if (series.current?.candles === candleSeries) candleSeries.detachPrimitive(primitive)
    }
  }, [measuring, compactPriceScale, showVolume, shortPriceLine, ema9])

  useEffect(() => {
    const visible = measurement && !measurement.to && hoverAnchor ? { from: measurement.from, to: hoverAnchor } : measurement
    ruler.current?.setMeasurement(visible, priceStep)
  }, [measurement, hoverAnchor, priceStep, measuring, compactPriceScale, showVolume, shortPriceLine, ema9])

  function priceAnchor(event: PointerEvent<HTMLDivElement>, clamp = false): PriceAnchor | null {
    const activeChart = chart.current
    if (!activeChart) return null
    const { left, top } = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - left
    const y = event.clientY - top
    const scale = activeChart.timeScale()
    const width = scale.width()
    const height = activeChart.panes()[0]?.getHeight() ?? 0
    if (!width || !height || (!clamp && (x < 0 || y < 0 || x >= width || y >= height))) return null
    const logical = scale.coordinateToLogical(Math.max(0, Math.min(x, width - 1)))
    const price = series.current?.candles.coordinateToPrice(Math.max(0, Math.min(y, height - 1)))
    if (logical === null || !drawable(price)) return null
    const step = priceStep ?? 0.01
    const level = Number((Math.round(price / step) * step).toFixed(8))
    return level > 0 ? { logical, price: level } : null
  }

  function startMeasure(event: PointerEvent<HTMLDivElement>) {
    if (!measureButtonLabel || (!measuring && !event.shiftKey) || event.button !== 0 || gesture.current) return
    if (!(event.target instanceof Element) || !event.target.closest('.candle-surface, .candle-measure-surface')) return
    const from = priceAnchor(event)
    if (!from) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.focus({ preventScroll: true })
    setMeasuring(true)
    const target = event.shiftKey ? null : hitRange(event)
    const edit = target && measurement?.to ? { range: { from: measurement.from, to: measurement.to }, target } : undefined
    gesture.current = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY, from, dragged: false,
      original: measurement, edit,
    }
    if (edit) setMeasureCursor('grabbing')
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  function hitRange(event: PointerEvent<HTMLDivElement>) {
    if (!measurement?.to) return null
    const { left, top } = event.currentTarget.getBoundingClientRect()
    return ruler.current?.hitTestRange(event.clientX - left, event.clientY - top) ?? null
  }

  function updateMeasurement(current: MeasureGesture, to: PriceAnchor) {
    const { edit, from } = current
    setMeasurement(edit ? moveRange(edit.range, edit.target, from, to, priceStep ?? 0.01) : { from, to })
  }

  function moveMeasure(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current
    if (!current) {
      if (!measuring) return
      if (measurement && !measurement.to) setHoverAnchor(priceAnchor(event))
      setMeasureCursor(!event.shiftKey && hitRange(event) ? 'grab' : 'crosshair')
      return
    }
    if (event.pointerId !== current.pointerId) return
    if (!current.dragged && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 4) return
    const to = priceAnchor(event, true)
    if (!to) return
    current.dragged = true
    updateMeasurement(current, to)
  }

  function finishMeasure(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current
    if (!current || event.pointerId !== current.pointerId) return
    gesture.current = null
    setHoverAnchor(null)
    setMeasureCursor(current.edit ? 'grab' : 'crosshair')
    const to = priceAnchor(event, true)
    if (!to) return
    const dragged = current.dragged || Math.hypot(event.clientX - current.x, event.clientY - current.y) >= 4
    if (dragged) updateMeasurement(current, to)
    else if (!current.edit) setMeasurement((previous) => previous && !previous.to ? { from: previous.from, to } : { from: to })
  }

  function cancelMeasureGesture() {
    if (gesture.current?.dragged) setMeasurement(gesture.current.original)
    gesture.current = null
    setHoverAnchor(null)
    setMeasureCursor('crosshair')
  }

  function clearMeasure() {
    cancelMeasureGesture()
    setMeasurement(null)
    setMeasuring(false)
  }

  useEffect(() => {
    const s = series.current
    if (!s || !chartCandles) return
    const bars = aggregateCandles(chartCandles, tf)
    const ts = chart.current?.timeScale()
    const previousCount = replayCount.current
    const previousRange = replay && previousCount ? ts?.getVisibleLogicalRange() : null
    s.candles.setData(bars)
    s.volume?.setData(bars.map((b) => ({ time: b.time, value: b.volume, color: b.close >= b.open ? 'rgba(52,211,153,0.35)' : 'rgba(251,113,133,0.35)' })))
    if (ema9) {
      ema.current = {}
      const high = []
      const low = []
      const close = []
      for (const bar of bars) {
        const value = nextEma9(bar, ema.current.current)
        ema.current = { previous: ema.current.current, current: value }
        high.push({ time: bar.time, value: value.high })
        low.push({ time: bar.time, value: value.low })
        close.push({ time: bar.time, value: value.close })
      }
      s.upper.setData(high)
      s.lower.setData(low)
      s.emaClose?.setData(close)
    } else {
      s.upper.setData(smas ? sma(bars, 20) : [])
      s.lower.setData(smas ? sma(bars, 50) : [])
    }
    lastBar.current = bars.at(-1) ?? null
    if (ts && bars.length) {
      if (replay && previousRange && bars.length >= previousCount) {
        const advance = previousRange.to >= previousCount - 1 ? bars.length - previousCount : 0
        ts.setVisibleLogicalRange({ from: previousRange.from + advance, to: previousRange.to + advance })
      } else {
        ts.setVisibleLogicalRange({ from: Math.max(0, bars.length - 120), to: bars.length + 2 })
      }
    }
    if (replay) replayCount.current = bars.length
  }, [chartCandles, replay, tf, smas, ema9, compactPriceScale, showVolume, shortPriceLine])

  const liveHistory = ema9 ? candles.data : undefined
  const checkCandleClose = useCallback(() => {
    const bar = lastBar.current
    const low = ema.current.current?.low
    if (!onCloseBelowEmaLow || !bar || low === undefined) return
    const closedAt = (bar.time - IST_OFFSET + barIntervalSeconds) * 1000
    if (closedAt <= lastCheckedClose.current || closedAt > Date.now()) return
    lastCheckedClose.current = closedAt
    if (bar.close < low) onCloseBelowEmaLow(closedAt)
  }, [onCloseBelowEmaLow, barIntervalSeconds])
  useImperativeHandle(checkCloseRef, () => checkCandleClose, [checkCandleClose])

  useEffect(() => {
    if (!onCloseBelowEmaLow) return
    // A quiet book may have no tick at the start of the next minute.
    const timer = window.setInterval(checkCandleClose, 250)
    return () => window.clearInterval(timer)
  }, [checkCandleClose, onCloseBelowEmaLow])

  // Move the last bar with live ticks (intraday timeframes).
  useEffect(() => {
    const s = series.current
    if (!drawable(lastPrice) || !intraday || !s) return
    const t = candleBucket(quoteAt ?? Date.now(), tf)
    const last = lastBar.current
    if (last && last.time > t) return
    if (last && last.time < t) checkCandleClose()
    const bar: Bar =
      last && last.time === t
        ? { ...last, high: Math.max(last.high, lastPrice), low: Math.min(last.low, lastPrice), close: lastPrice }
        : { time: t, open: lastPrice, high: lastPrice, low: lastPrice, close: lastPrice, volume: 0 }
    if (ema9) {
      // Recalculate a forming candle from the preceding bar, regardless of tick count.
      const previous = last?.time === t ? ema.current.previous : ema.current.current
      const value = nextEma9(bar, previous)
      ema.current = { previous, current: value }
      s.upper.update({ time: t, value: value.high })
      s.lower.update({ time: t, value: value.low })
      s.emaClose?.update({ time: t, value: value.close })
    }
    s.candles.update(bar)
    lastBar.current = bar
  }, [lastPrice, quoteAt, tf, intraday, ema9, liveHistory, compactPriceScale, showVolume, shortPriceLine, checkCandleClose])

  return (
    <>
      <ErrorBox error={replay ? null : candles.error} />
      {chartCandles?.length === 0 && <div className="small muted" style={{ padding: '8px 0' }}>No candles for this range.</div>}
      <div className="candles" tabIndex={measureButtonLabel ? -1 : undefined} onPointerDownCapture={startMeasure}
        onPointerMove={moveMeasure} onPointerUp={finishMeasure} onPointerLeave={() => setHoverAnchor(null)}
        onPointerCancel={cancelMeasureGesture} onLostPointerCapture={cancelMeasureGesture}
        onKeyDown={(event) => {
          if (!measuring) return
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); clearMeasure() }
          if (event.key === ' ' && event.target === event.currentTarget) event.preventDefault()
        }}>
        <div className="candle-surface" ref={el} />
        {measuring && <div className="candle-measure-surface" aria-hidden="true" style={{ cursor: measureCursor }} />}
        {(liveButtonLabel || ema9 || measureButtonLabel) && (
          <div className="candle-overlay">
            {liveButtonLabel && (
              <button className="candle-live-button primary sm" type="button" aria-label={liveButtonLabel}
                title="Jump to the latest candle" onClick={() => {
                  const scale = chart.current?.timeScale()
                  if (scale) scale.applyOptions({ rightOffsetPixels: scale.width() * LIVE_RIGHT_MARGIN })
                }}>
                {replay ? 'Latest' : 'Live'}
              </button>
            )}
            {ema9 && <button type="button" className="candle-live-button sm" aria-label="Show EMA 9 lines"
              aria-pressed={showEma} title={showEma ? 'Hide EMA 9 lines' : 'Show EMA 9 lines'} onClick={toggleEma}>EMA 9</button>}
            {ema9 && showEma && (
              <ul className="candle-ema-legend" aria-label="Chart indicators">
                <li><i style={{ background: EMA_HIGH_COLOR }} />EMA 9 High</li>
                <li><i style={{ background: EMA_LOW_COLOR }} />EMA 9 Low</li>
                <li><i style={{ background: EMA_CLOSE_COLOR }} />EMA 9 Close</li>
              </ul>
            )}
            {measureButtonLabel && (
              <button type="button" className={`candle-live-button sm${measuring ? ' primary' : ''}`}
                aria-label={measureButtonLabel} aria-pressed={measuring} title="Measure prices (Shift-click on chart)"
                onClick={() => { if (measuring) clearMeasure(); else setMeasuring(true) }}>
                Measure
              </button>
            )}
            {measuring && (
              <span className={measurement?.to ? 'candle-measure-announcement' : 'candle-ema-legend'} aria-live="polite">
                {!measurement ? 'Drag between two prices' : !measurement.to
                  ? `${fmtNum(measurement.from.price)} · Select the ending price`
                  : `${fmtNum(measurement.from.price)} → ${fmtNum(measurement.to.price)} · ${rangeLabel(measurement.from, measurement.to, priceStep)}`}
              </span>
            )}
          </div>
        )}
      </div>
    </>
  )
}
