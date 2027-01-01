import { useEffect, useEffectEvent, useMemo, useState, type FormEvent } from 'react'
import { useCurrentAccount } from '../accounts'
import { api, unwrap } from '../api/client'
import type { Candle } from '../api/types'
import { Icon } from '../components/icons'
import { InstrumentInput } from '../components/InstrumentInput'
import { Page } from '../components/Page'
import { Card, Empty, ErrorBox, NeedAccount, Pnl, fmtNum, istDay, useLoad } from '../components/ui'
import { useChartFullscreen } from '../components/useChartFullscreen'
import { optionSide } from '../market'
import { testSymbol } from '../strategies'
import { CandleChart, INTRADAY_TIMEFRAMES, aggregateCandles, candleBucket, nextEma9 } from './Market'

type Selection = { symbol: string; day: string }
type ReplayRequest = Selection & { id: number; latest?: true }
type Risk = { quantity: number; stop: number; target: number }
type Position = Risk & { price: number; time: string }
type Trade = Position & { exit: number; closedAt: string; reason: 'SL' | 'TP' }
type Replay = { index: number; armed: boolean; pending: Risk | null; position: Position | null; trades: Trade[]; notice: string | null }
type Timeframe = typeof INTRADAY_TIMEFRAMES[number]

const START: Replay = { index: 0, armed: false, pending: null, position: null, trades: [], notice: null }
const MINUTE = 60_000
const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })

function validRisk(risk: Risk) {
  return Number.isSafeInteger(risk.quantity) && risk.quantity > 0 && risk.stop >= 0.01 && risk.target >= 0.01
    && Number.isFinite(risk.stop) && Number.isFinite(risk.target)
}

function daysBefore(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)
}

function advance(previous: Replay, candle: Candle, emaLow?: number): Replay {
  const next = { ...previous, index: previous.index + 1 }
  let position = previous.position
  if (previous.pending) {
    position = { ...previous.pending, price: candle.open, time: candle.time }
    next.pending = null
    next.notice = `Simulated Buy filled at ${fmtNum(position.price)}`
  }
  if (position) {
    const stop = position.price - position.stop
    const target = position.price + position.target
    // The open is observed first. If the candle touches both levels later, assume the stop came first.
    const reason = candle.open <= stop ? 'SL' : candle.open >= target ? 'TP'
      : candle.low <= stop ? 'SL' : candle.high >= target ? 'TP' : null
    if (reason) {
      const exit = reason === 'SL' ? Math.min(candle.open, stop) : Math.max(candle.open, target)
      next.trades = [...previous.trades, { ...position, exit, closedAt: candle.time, reason }]
      next.notice = `${reason} hit · Simulated exit at ${fmtNum(exit)}`
      position = null
    }
  }
  next.position = position
  if (next.armed && emaLow !== undefined && candle.close < emaLow) {
    next.armed = false
  }
  return next
}

export default function Backtesting() {
  const account = useCurrentAccount()
  return <Page title="Backtesting" bodyClassName="manual-page" actions={account && <span className="small muted">{account.label}</span>}>
    {account ? <BacktestAccount key={account.id} accountId={account.id} defaultSymbol={testSymbol(account)} /> : <NeedAccount />}
  </Page>
}

function BacktestAccount({ accountId, defaultSymbol }: { accountId: number; defaultSymbol: string }) {
  const [request, setRequest] = useState<ReplayRequest>(() => ({ symbol: defaultSymbol, day: istDay(), id: 0, latest: true }))
  const [symbol, setSymbol] = useState(request.symbol)
  const [day, setDay] = useState(request.day)
  const [editing, setEditing] = useState<'instrument' | 'date' | null>(null)
  const history = useLoad(async () => {
    const { symbol, day } = request
    const rows = await unwrap<Candle[]>(api.GET('/api/accounts/{account_id}/market/candles', {
      params: { path: { account_id: accountId }, query: { symbol, resolution: '1', start: daysBefore(day, request.latest ? 14 : 7), end: day } },
    }))
    const before = Date.now() - MINUTE
    const candles = rows.flatMap((row) => {
      const time = Date.parse(row.time)
      if (!Number.isFinite(time) || time > before || ![row.open, row.high, row.low, row.close].every(Number.isFinite)) return []
      return [{ row, day: istDay(new Date(time)) }]
    })
    const selectedDay = request.latest
      ? candles.reduce((latest, candle) => candle.day <= day && candle.day > latest ? candle.day : latest, '') || day
      : day
    const warmup = candles.filter((candle) => candle.day < selectedDay).map(({ row }) => row)
    const session = candles.filter((candle) => candle.day === selectedDay).map(({ row }) => row)
    return { request, selection: { symbol, day: selectedDay }, warmup, session }
  }, [accountId, request])
  const current = history.data?.request === request ? history.data : undefined
  const selection = current?.selection ?? request
  const loaded = current && current.session.length > 0 ? current : undefined

  function edit(mode: 'instrument' | 'date') {
    setSymbol(selection.symbol)
    setDay(selection.day)
    setEditing(mode)
  }

  function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const contract = editing === 'date' ? request.symbol : symbol.trim().toUpperCase()
    if (!contract || !day || day > istDay()) return
    setRequest((previous) => ({ symbol: contract, day, id: previous.id + 1 }))
    setEditing(null)
  }

  return <div className="manual-workspace backtesting-workspace stack tight">
    {!editing ? (
      <div className="backtesting-selection small">
        <span className="mono ellipsis" title={`${selection.symbol} · ${selection.day}`}>
          {selection.symbol} <span className="muted">· {selection.day}</span>
        </span>
        <div className="backtesting-selection-actions row">
          <button className="ghost sm" type="button" onClick={() => edit('date')}>Go to date</button>
          <button className="ghost sm" type="button" aria-label="Change replay selection" onClick={() => edit('instrument')}>Change</button>
        </div>
      </div>
    ) : (
      <form className={editing === 'date' ? 'backtesting-date-picker row' : 'backtesting-picker editing'} onSubmit={load}>
        {editing === 'instrument' && <InstrumentInput accountId={accountId} value={symbol} onChange={setSymbol} onPick={setSymbol} autoFocus
          listId="backtesting-instruments" includeOptions includeFutures placeholder="Search a PE, CE, or other instrument" />}
        <input type="date" aria-label="Replay date" value={day} max={istDay()} required autoFocus={editing === 'date'} onChange={(event) => setDay(event.target.value)} />
        <button type="submit">{editing === 'date' ? 'Go' : 'Load replay'}</button>
        <button className="ghost" type="button" onClick={() => setEditing(null)}>Cancel</button>
      </form>
    )}
    {loaded ? <ReplayChart key={loaded.request.id} accountId={accountId} selection={loaded.selection} warmup={loaded.warmup} session={loaded.session} />
      : current ? <Empty>{request.latest ? `No one-minute candles returned for ${request.symbol} in the last two weeks.`
        : `No one-minute candles returned for ${request.symbol} on ${request.day}.`}</Empty>
      : history.error && !history.loading ? <ErrorBox error={history.error} />
      : <Empty>Loading one-minute candles…</Empty>}
  </div>
}

function ReplayChart({ accountId, selection, warmup, session }: { accountId: number; selection: Selection; warmup: Candle[]; session: Candle[] }) {
  const { symbol, day } = selection
  const { panel, fullscreenButton, fullscreen, toggleFullscreen, handleExpandedKeys } = useChartFullscreen()
  const [replay, setReplay] = useState(START)
  const [playing, setPlaying] = useState(false)
  const [timeframe, setTimeframe] = useState<Timeframe>('1m')
  const [risk, setRisk] = useState<Risk>({ quantity: 1, stop: 5, target: 20 })
  const [riskDraft, setRiskDraft] = useState<Risk | null>(null)
  const [chartVersion, setChartVersion] = useState(0)
  const label = optionSide(symbol) ?? ''
  const { data: priceSpec } = useLoad(() => label ? unwrap(api.GET('/api/accounts/{account_id}/manual-trading/tick-size', {
    params: { path: { account_id: accountId }, query: { symbol } },
  })) : Promise.resolve(undefined), [accountId, symbol, label])
  const activationKey = label ? label[0] : 'A'
  const activationLabel = `${replay.armed ? 'Deactivate' : 'Activate'}${label ? ` ${label}` : ''}`
  const shown = useMemo(() => [...warmup, ...session.slice(0, replay.index + 1)], [warmup, session, replay.index])
  const replayBars = useMemo(() => {
    let ema: ReturnType<typeof nextEma9> | undefined
    const lows = new Map<number, number>()
    for (const bar of aggregateCandles([...warmup, ...session], timeframe)) {
      ema = nextEma9(bar, ema)
      lows.set(bar.time, ema.low)
    }
    const timestamps = session.map((candle) => candleBucket(Date.parse(candle.time), timeframe))
    return timestamps.flatMap((timestamp, index) => timestamp === timestamps[index + 1] ? [] : [{ end: index, emaLow: lows.get(timestamp) }])
  }, [warmup, session, timeframe])
  const replayBarIndex = replayBars.findIndex(({ end }) => end >= replay.index)
  const candle = session[replay.index]
  const finished = replay.index >= session.length - 1
  const riskLocked = !!(replay.pending || replay.position)
  const canActivate = !finished && !riskLocked && !riskDraft && validRisk(risk)
  const canBuy = canActivate && replay.armed
  const pnl = replay.trades.reduce((sum, trade) => sum + (trade.exit - trade.price) * trade.quantity, 0)

  function step() {
    setReplay((previous) => {
      const bar = replayBars.find(({ end }) => end > previous.index)
      if (!bar) return previous
      let result = previous
      for (let index = previous.index + 1; index <= bar.end; index++) {
        result = advance(result, session[index], index === bar.end ? bar.emaLow : undefined)
      }
      return bar.end === session.length - 1 ? { ...result, armed: false } : result
    })
  }

  const stepFromTimer = useEffectEvent(step)
  useEffect(() => {
    if (!playing || finished) return
    const timer = window.setInterval(() => stepFromTimer(), 1000)
    return () => window.clearInterval(timer)
  }, [playing, finished])

  function toggleActivation() {
    if (canActivate) setReplay((previous) => ({ ...previous, armed: !previous.armed, notice: null }))
  }

  function triggerBuy() {
    if (canBuy) setReplay((previous) => previous.armed && !previous.pending && !previous.position
      ? { ...previous, armed: false, pending: risk, notice: null } : previous)
  }

  function updateRisk(key: keyof Risk, value: string) {
    setRiskDraft((previous) => previous && { ...previous, [key]: Number(value) })
  }

  function toggleRisk() {
    if (!riskDraft) setReplay((previous) => previous.armed ? { ...previous, armed: false } : previous)
    setRiskDraft(riskDraft ? null : risk)
  }

  function applyRisk(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!riskDraft || riskLocked || !validRisk(riskDraft)) return
    setRisk(riskDraft)
    setRiskDraft(null)
  }

  const onTradingKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    const control = event.target instanceof Element && event.target.closest('input, select, textarea, button, a, summary, [contenteditable]')
    if (control && !control.closest('.manual-buy-actions')) return
    if (event.key.toUpperCase() === activationKey && canActivate) {
      event.preventDefault()
      toggleActivation()
    } else if (event.key === ' ' && !event.shiftKey && canBuy) {
      event.preventDefault()
      triggerBuy()
    }
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => onTradingKey(event)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const fullscreenLabel = fullscreen ? 'Exit backtesting fullscreen' : 'Fullscreen backtesting chart'
  const tradeSummary = <>{replay.trades.length} closed · P&amp;L <Pnl value={pnl} /></>
  const tradeStatus = [
    replay.pending ? 'Buy queued for the next candle open' : replay.notice,
    replay.position && `${replay.position.quantity} units open · Entry ${fmtNum(replay.position.price)}`,
    finished && 'End of replay',
  ].filter(Boolean).join(' · ')
  return <Card className="manual-panel backtesting-panel">
    <div ref={panel} className={`manual-chart stack tight${fullscreen === 'expanded' ? ' manual-chart-expanded' : ''}`}
      data-entry-state={canBuy ? 'ready' : undefined} role={fullscreen === 'expanded' ? 'dialog' : undefined}
      aria-modal={fullscreen === 'expanded' || undefined} aria-label={fullscreen === 'expanded' ? 'Backtesting chart fullscreen' : undefined}
      onKeyDown={handleExpandedKeys}>
      <div className="manual-chart-toolbar between small muted">
        <div className="backtesting-heading">
          <span className="mono ellipsis" title={`${symbol} · ${day}`}>{symbol} · {day}</span>
          <span className="mono backtesting-clock">{clock.format(new Date(candle.time))} IST</span>
          <select className="backtesting-timeframe" aria-label="Replay timeframe" value={timeframe}
            onChange={(event) => setTimeframe(event.target.value as Timeframe)}>
            {INTRADAY_TIMEFRAMES.map((interval) => <option key={interval} value={interval}>{interval}</option>)}
          </select>
        </div>
        <div className="manual-chart-actions row">
          <span className="mono" aria-label="Latest replay price">{fmtNum(candle.close)}</span>
          <button className="ghost sm" type="button" aria-expanded={!!riskDraft} aria-controls="replay-risk"
            onClick={toggleRisk}><Icon name="settings" size={14} /> SL {risk.stop} · TP {risk.target}</button>
          {replay.trades.length ? (
            <details className="backtesting-trade-summary">
              <summary>{tradeSummary}</summary>
              <ul>{replay.trades.map((trade) => <li key={trade.closedAt}>
                {clock.format(new Date(trade.time))} → {clock.format(new Date(trade.closedAt))} · {fmtNum(trade.price)} → {fmtNum(trade.exit)} · {trade.reason}
              </li>)}</ul>
            </details>
          ) : <span className="backtesting-trade-summary">{tradeSummary}</span>}
          <button ref={fullscreenButton} className="ghost icon sm" type="button" aria-label={fullscreenLabel}
            title={fullscreenLabel} onClick={() => void toggleFullscreen()}><Icon name={fullscreen ? 'minimize' : 'maximize'} size={16} /></button>
        </div>
      </div>
      <CandleChart key={`${chartVersion}:${timeframe}`} accountId={accountId} symbol={symbol} tf={timeframe} emaHighLow compactPriceScale showVolume={false} shortPriceLine
        emaVisibilityKey="autotrade.backtesting.ema"
        historicalCandles={shown} liveButtonLabel="Latest replay candle" measureButtonLabel="Measure replay prices" tickSize={priceSpec?.tick_size} />
      <div id="replay-risk" hidden={!riskDraft}>
        {riskDraft && <form className="manual-risk" onSubmit={applyRisk}>
          <label className="field">Units<input type="number" min="1" step="1" value={riskDraft.quantity || ''} required
            disabled={riskLocked} onChange={(e) => updateRisk('quantity', e.target.value)} /></label>
          <label className="field">SL points<input type="number" min="0.01" step="0.01" value={riskDraft.stop || ''} required
            disabled={riskLocked} onChange={(e) => updateRisk('stop', e.target.value)} /></label>
          <label className="field">TP points<input type="number" min="0.01" step="0.01" value={riskDraft.target || ''} required
            disabled={riskLocked} onChange={(e) => updateRisk('target', e.target.value)} /></label>
          <button className="sm" type="submit" disabled={riskLocked || !validRisk(riskDraft)}>Apply</button>
        </form>}
      </div>
      <div className="backtesting-transport">
        <button className="sm" type="button" disabled={finished} onClick={() => setPlaying(!playing)}>{playing && !finished ? 'Pause' : 'Play'}</button>
        <button className="buy sm" type="button" disabled={finished} onClick={step}>Next candle</button>
        <div className="backtesting-replay-progress row">
          <button className="ghost sm" type="button" onClick={() => { setPlaying(false); setReplay(START); setChartVersion((version) => version + 1) }}>Reset replay</button>
          <span className="small muted">Candle {replayBarIndex + 1} of {replayBars.length}</span>
        </div>
      </div>
      <div className="manual-buy-actions">
        <button type="button" className={canBuy ? 'primary' : ''} aria-keyshortcuts={activationKey} disabled={!canActivate} onClick={toggleActivation}>
          <span>{activationLabel}</span><kbd className="kbd" aria-hidden="true">{activationKey}</kbd>
        </button>
        <button type="button" className={canBuy ? 'buy block' : 'block'} aria-keyshortcuts="Space" disabled={!canBuy} onClick={triggerBuy}>
          <span>Simulate Buy{label && ` ${label}`}</span><kbd className="kbd" aria-hidden="true">Space</kbd>
        </button>
      </div>
      {tradeStatus && <div className="manual-trade-status small muted" role="status">{tradeStatus}</div>}
    </div>
  </Card>
}
