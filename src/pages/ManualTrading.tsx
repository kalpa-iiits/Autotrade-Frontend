import { useCallback, useEffect, useEffectEvent, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useCurrentAccount } from '../accounts'
import { api, errorMessage, unwrap, type Schemas } from '../api/client'
import { ReconnectingSocket } from '../api/socket'
import type { OrdersMessage, Position } from '../api/types'
import { useAuth } from '../auth'
import { ArrowBbo, freshBbo } from '../components/ArrowBbo'
import { Icon } from '../components/icons'
import { InstrumentInput } from '../components/InstrumentInput'
import { Page } from '../components/Page'
import { Card, Empty, ErrorBox, NeedAccount, fmtNum, istDay, useLoad, useNow } from '../components/ui'
import { useChartFullscreen } from '../components/useChartFullscreen'
import { useLive } from '../live'
import { isIstWeekday, optionSide } from '../market'
import { useQuotes, type BboQuote, type Quote } from '../quotes'
import { useSummary } from '../summary'
import { CandleChart } from './Market'

type Side = 'PE' | 'CE'
type Prepared = Schemas['ManualOptionStatus']
type Activation = { side: Side; instanceId: number; revision: string; at: number }
type ChangeActivation = (next: Activation | null, expected?: Activation) => boolean
type ExitNotice = { hit: 'TP' | 'SL'; orderId: string | null }
type BuyReply = {
  type: 'ack' | 'error' | 'welcome' | 'pong'
  request_id?: string
  outcome?: string
  order_id?: string | null
  message?: string | null
  dispatch_ms?: number | null
  broker_reply_ms?: number | null
  sdk_start_ms?: number | null
  error?: string
}

type BuyLatency = {
  triggerToAck: number
  dispatch?: number | null
  brokerReply?: number | null
  sdkStart?: number | null
}

const SIDES = ['PE', 'CE'] as const
const ACTIVATE_KEYS = { PE: 'P', CE: 'C' } as const
const FILL_TONE_HZ = { PE: 523, CE: 880 } as const
const POSITION_REFRESH_MS = 20_000
const tradeTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit',
})
const selectionKey = (accountId: number, side: Side) => `autotrade.manual.${accountId}.${side}`

function initialSymbol(accountId: number, side: Side) {
  try {
    return localStorage.getItem(selectionKey(accountId, side)) ?? ''
  } catch {
    return ''
  }
}

function hasTwoSidedBook(book: BboQuote | undefined, streaming: boolean, now: number) {
  const depth = freshBbo(book, streaming, now)
  return Boolean(depth && depth.bid > 0 && depth.ask >= depth.bid)
}

function playFillTone(audio: AudioContext, side: Side, at: number, duration: number) {
  const tone = audio.createOscillator()
  const volume = audio.createGain()
  tone.frequency.value = FILL_TONE_HZ[side]
  volume.gain.setValueAtTime(0, at)
  volume.gain.linearRampToValueAtTime(0.18, at + 0.02)
  volume.gain.linearRampToValueAtTime(0, at + duration - 0.01)
  tone.connect(volume)
  volume.connect(audio.destination)
  tone.start(at)
  tone.stop(at + duration)
}

function ActivePosition({ side, positions, error }: { side: Side; positions?: Position[]; error: string | null }) {
  const label = `Active ${side} position`
  return (
    <section className="manual-active-position small" aria-label={label}>
      <strong><span className={`dot${error ? ' warn' : positions?.length ? ' good' : ''}`} aria-hidden="true" /> {label}</strong>
      {positions?.map(({ symbol, quantity, avg_price }, index) => (
        <span key={`${symbol}:${index}`} className="manual-active-contract">
          <span className="mono">{symbol}</span> · {Math.abs(quantity)} {quantity < 0 ? 'units short' : 'units long'} · Avg {fmtNum(avg_price)}
        </span>
      ))}
      {error ? <span className="muted">{positions?.length ? 'Last known · Refresh failed' : 'Broker positions unavailable'}</span>
        : !positions ? <span className="muted">Checking broker…</span>
        : positions.length === 0 && <span className="muted">No open position</span>}
    </section>
  )
}

export default function ManualTrading() {
  const account = useCurrentAccount()
  return (
    <Page title="Manual Trading" bodyClassName="manual-page"
      actions={account && <span className="small muted">{account.label}</span>}>
      {!account ? <NeedAccount /> : ['arrow', 'fyers', 'zerodha'].includes(account.broker)
        ? <ManualAccount key={account.id} accountId={account.id} accountLabel={account.label} />
        : <Empty>Select an Arrow, FYERS, or Zerodha account for streamed best bids and offers.</Empty>}
    </Page>
  )
}

function ManualAccount({ accountId, accountLabel }: { accountId: number; accountLabel: string }) {
  const { orders, positions } = useSummary()
  const [activation, setActivation] = useState<Activation | null>(null)
  const [exits, setExits] = useState<Partial<Record<number, ExitNotice>>>({})
  const [buyOrders, setBuyOrders] = useState<Record<string, Side>>({})
  const [audioReady, setAudioReady] = useState(false)
  const audio = useRef<AudioContext | null>(null)
  const nextToneAt = useRef(0)
  const announcedOrders = useRef(new Set<string>())
  const currentActivation = useRef<Activation | null>(null)
  const changeActivation = useCallback<ChangeActivation>((next, expected) => {
    if (expected && currentActivation.current !== expected) return false
    currentActivation.current = next
    setActivation(next)
    return true
  }, [])
  const trackBuy = useCallback((orderId: string, side: Side) => {
    setBuyOrders((prev) => prev[orderId] === side ? prev : { ...prev, [orderId]: side })
  }, [])
  const onOrder = useCallback((message: OrdersMessage) => {
    if (message.type !== 'strategy_signal' || message.account_id !== accountId) return
    const { instance_id: instanceId, reason, order_id: orderId, symbol } = message.signal
    if (reason === 'Manual option buy' && orderId) {
      const side = optionSide(symbol)
      if (side) trackBuy(orderId, side)
      setExits((prev) => ({ ...prev, [instanceId]: undefined }))
      return
    }
    if (reason !== 'Manual trading stop-loss' && reason !== 'Manual trading take-profit') return
    setExits((prev) => ({
      ...prev, [instanceId]: {
        hit: reason === 'Manual trading stop-loss' ? 'SL' : 'TP',
        orderId: orderId ?? prev[instanceId]?.orderId ?? null,
      },
    }))
    const current = currentActivation.current
    if (current?.instanceId === instanceId) changeActivation(null, current)
  }, [accountId, changeActivation, trackBuy])
  useLive(onOrder)
  const [symbols, setSymbols] = useState(() => ({
    PE: initialSymbol(accountId, 'PE'), CE: initialSymbol(accountId, 'CE'),
  }))
  const { quotes, books, state, error } = useQuotes(accountId, SIDES.map((side) => symbols[side]).filter(Boolean), true)
  const { data, error: statusError, reload, setData } = useLoad(() =>
    unwrap(api.GET('/api/accounts/{account_id}/manual-trading', {
      params: { path: { account_id: accountId } },
    })),
  )
  useEffect(() => {
    const timer = window.setInterval(() => void reload(), 2_000)
    return () => window.clearInterval(timer)
  }, [reload])

  const refreshPositions = useEffectEvent(() => {
    if (!positions.loading) void positions.reload()
  })
  useEffect(() => {
    const timer = window.setInterval(() => refreshPositions(), POSITION_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!window.AudioContext) return
    // Use the first page interaction to satisfy browser audio autoplay rules.
    function unlockAudio() {
      try {
        if (!audio.current) {
          const context = new AudioContext()
          context.onstatechange = () => setAudioReady(context.state === 'running')
          audio.current = context
        }
        setAudioReady(audio.current.state === 'running')
        if (audio.current.state !== 'running') void audio.current.resume().catch(() => {})
      } catch {
        // Keep the visual exit status available if audio cannot start.
      }
    }
    window.addEventListener('click', unlockAudio, true)
    window.addEventListener('keydown', unlockAudio, true)
    return () => {
      window.removeEventListener('click', unlockAudio, true)
      window.removeEventListener('keydown', unlockAudio, true)
      const context = audio.current
      audio.current = null
      if (context) {
        context.onstatechange = null
        void context.close().catch(() => {})
      }
    }
  }, [])

  function select(side: Side, symbol: string) {
    const next = symbol.trim().toUpperCase()
    if (!next) return
    const current = currentActivation.current
    if (current?.side === side && next !== symbols[side]) changeActivation(null, current)
    setSymbols((prev) => ({ ...prev, [side]: next }))
    try {
      localStorage.setItem(selectionKey(accountId, side), next)
    } catch {
      // The page still works with browser storage disabled.
    }
  }

  function sideEntryBlock(side: Side) {
    if (positions.data?.some((position) => position.quantity !== 0 && optionSide(position.symbol) === side)) {
      return `A ${side} position is already open on this account`
    }
    if (data?.some((row) => row.side === side && row.position)) return `A ${side} position is already open on this account`
    if (data?.some((row) => row.side === side && row.busy)
      || orders.data?.some((order) => order.status === 'OPEN' && optionSide(order.symbol) === side)) {
      return `A ${side} order is already in progress on this account`
    }
    return null
  }

  function exitLabel(prepared: Prepared | undefined) {
    const exit = prepared && exits[prepared.instance_id]
    if (!exit) return null
    const filled = orders.data?.some((order) => order.id === exit.orderId && order.status === 'FILLED')
    return filled ? `${exit.hit} hit · Exit filled` : `${exit.hit} hit`
  }

  const brokerStatusAvailable = positions.data !== undefined && orders.data !== undefined && !positions.error && !orders.error
  const peBlock = sideEntryBlock('PE')
  const ceBlock = sideEntryBlock('CE')

  useEffect(() => {
    const context = audio.current
    if (!audioReady || !context || context.state !== 'running' || !orders.data) return
    const filledOrders = new Set(orders.data.filter((order) => order.status === 'FILLED').map((order) => order.id))
    const announce = (orderId: string, side: Side, entry: boolean) => {
      if (!filledOrders.has(orderId) || announcedOrders.current.has(orderId)) return
      const at = Math.max(context.currentTime, nextToneAt.current)
      playFillTone(context, side, at, entry ? 0.12 : 0.28)
      if (entry) playFillTone(context, side, at + 0.17, 0.12)
      nextToneAt.current = at + 0.35
      announcedOrders.current.add(orderId)
    }

    for (const [orderId, side] of Object.entries(buyOrders)) announce(orderId, side, true)

    if (!brokerStatusAvailable || statusError) return
    for (const row of data ?? []) {
      if (row.side === 'PE' ? peBlock : ceBlock) continue
      const orderId = exits[row.instance_id]?.orderId
      if (orderId) announce(orderId, row.side, false)
    }
  }, [audioReady, brokerStatusAvailable, statusError, data, buyOrders, exits, orders.data, peBlock, ceBlock])

  return (
    <div className="manual-workspace stack tight">
      <ErrorBox error={error ?? statusError} />
      <div className="manual-grid">
        {SIDES.map((side) => {
          const prepared = data?.find((row) => row.symbol === symbols[side] && row.side === side)
          const positionReadout = <ActivePosition side={side} error={positions.error}
            positions={positions.data?.filter((position) => position.quantity !== 0 && optionSide(position.symbol) === side)} />
          return (
            <Card key={side} title={side} className="manual-panel"
              actions={<ContractPicker accountId={accountId} side={side} symbol={symbols[side]}
                onSelect={(symbol) => select(side, symbol)} />}>
              {symbols[side] ? (
                <TradeChart key={symbols[side]} accountId={accountId} accountLabel={accountLabel} side={side} symbol={symbols[side]}
                  prepared={prepared} exitLabel={exitLabel(prepared)} brokerStatusAvailable={brokerStatusAvailable}
                  sideEntryBlock={side === 'PE' ? peBlock : ceBlock} statusAvailable={statusError === null}
                  streaming={state === 'open'} quote={quotes[symbols[side]]}
                  book={books[symbols[side]]}
                  positionReadout={positionReadout}
                  activation={activation?.side === side ? activation : null} changeActivation={changeActivation} onBuySubmitted={trackBuy}
                  reload={reload} onPrepared={(row) => {
                    setData((rows) => [...(rows ?? []).filter((item) => item.instance_id !== row.instance_id), row])
                    void reload()
                  }} />
              ) : <><Empty>Load a {side} contract to see its chart.</Empty>{positionReadout}</>}
            </Card>
          )
        })}
      </div>
      {data?.filter((row) => row.busy && !Object.values(symbols).includes(row.symbol)).map((row) => (
        <div className="row small muted" key={row.instance_id}>
          <button className="ghost sm" onClick={() => select(row.side, row.symbol)}>{row.symbol}</button>
          {row.position > 0 ? `${row.position} units open` : 'Order in progress'}
        </div>
      ))}
    </div>
  )
}

function ContractPicker({ accountId, side, symbol, onSelect }: {
  accountId: number; side: Side; symbol: string; onSelect: (symbol: string) => void
}) {
  const [entry, setEntry] = useState<string | null>(null)
  function load(value: string) {
    if (!value.trim()) return
    onSelect(value)
    setEntry(null)
  }
  if (symbol && entry === null) {
    return (
      <div className="manual-contract">
        <span className="mono small ellipsis" title={symbol}>{symbol}</span>
        <button className="ghost sm" type="button" aria-label={`Change ${side} contract`}
          onClick={() => setEntry(symbol)}>Change</button>
      </div>
    )
  }
  return (
    <form className={symbol ? 'manual-picker editing' : 'manual-picker'}
      onSubmit={(event) => { event.preventDefault(); load(entry ?? '') }}
      onKeyDown={(event) => { if (symbol && event.key === 'Escape') setEntry(null) }}>
      <InstrumentInput accountId={accountId} value={entry ?? ''} onChange={setEntry}
        onPick={load} listId={`manual-${side}-contracts`} includeOptions derivativesOnly autoFocus={Boolean(symbol)}
        placeholder={`Search ${side} contracts`} />
      <button type="submit">Load {side}</button>
      {symbol && (
        <button className="ghost icon" type="button" aria-label={`Cancel changing ${side} contract`}
          onClick={() => setEntry(null)}><Icon name="close" size={16} /></button>
      )}
    </form>
  )
}

function TradeChart({ accountId, accountLabel, side, symbol, prepared, exitLabel, brokerStatusAvailable, sideEntryBlock, statusAvailable, streaming, quote, book, positionReadout, activation, changeActivation, onBuySubmitted, reload, onPrepared }: {
  accountId: number
  accountLabel: string
  side: Side
  symbol: string
  prepared?: Prepared
  exitLabel: string | null
  brokerStatusAvailable: boolean
  sideEntryBlock: string | null
  statusAvailable: boolean
  streaming: boolean
  quote?: Quote
  book?: BboQuote
  positionReadout: ReactNode
  activation: Activation | null
  changeActivation: ChangeActivation
  onBuySubmitted: (orderId: string, side: Side) => void
  reload: () => Promise<void>
  onPrepared: (row: Prepared) => void
}) {
  const { signedOut } = useAuth()
  const { data: priceSpec } = useLoad(() => unwrap(api.GET('/api/accounts/{account_id}/manual-trading/tick-size', {
    params: { path: { account_id: accountId }, query: { symbol } },
  })), [accountId, symbol])
  const [socket] = useState(() =>
    new ReconnectingSocket<BuyReply>(`/api/accounts/${accountId}/ws/manual-trading`, { onUnauthorized: signedOut }),
  )
  const { panel, fullscreenButton, fullscreen, toggleFullscreen, handleExpandedKeys } = useChartFullscreen()
  const activateButton = useRef<HTMLButtonElement>(null)
  const triggerButton = useRef<HTMLButtonElement>(null)
  const checkCandleClose = useRef<(() => void) | null>(null)
  const [connected, setConnected] = useState(false)
  const [sending, setSending] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const [editingRisk, setEditingRisk] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [latency, setLatency] = useState<BuyLatency | null>(null)
  const inFlight = useRef<{ id: string; triggerAt: number } | null>(null)
  const [draft, setDraft] = useState<Partial<Record<'lots' | 'stop_loss_points' | 'take_profit_points', string>>>({})
  const now = useNow(250)
  const bbo = hasTwoSidedBook(book, streaming, now.getTime())
  const values = {
    lots: draft.lots ?? prepared?.lots ?? 1,
    stop_loss_points: draft.stop_loss_points ?? prepared?.stop_loss_points ?? 5,
    take_profit_points: draft.take_profit_points ?? prepared?.take_profit_points ?? 20,
  }
  const changed = !prepared || Object.entries(values).some(([key, value]) =>
    Number(value) !== prepared[key as keyof typeof values],
  )
  const showRisk = !prepared?.running || editingRisk || changed
  const time = tradeTime.format(now)
  const sessionOpen = isIstWeekday(now) && time >= '09:15' && time < '15:20'
    && (!prepared || istDay(now) <= prepared.expiry)
  const canActivate = Boolean(prepared?.running && statusAvailable && !prepared.error && !changed && !sideEntryBlock
    && !prepared.busy && connected && streaming && sessionOpen && !preparing && !sending)
  const activated = canActivate && activation !== null && prepared?.instance_id === activation.instanceId
    && prepared.revision === activation.revision
  const canTrigger = activated && bbo

  useEffect(() => {
    if (activation && !activated) changeActivation(null, activation)
  }, [activation, activated, changeActivation])

  const onCloseBelowEmaLow = useCallback((closedAt: number) => {
    if (activation && closedAt >= activation.at) changeActivation(null, activation)
  }, [activation, changeActivation])

  useEffect(() => {
    const offState = socket.onState((state) => {
      setConnected(state === 'open')
      if (state === 'closed' && inFlight.current) {
        inFlight.current = null
        setSending(false)
        setError('Buy acknowledgement interrupted. Check Orders before submitting again.')
        void reload()
      }
    })
    const offMessage = socket.subscribe((reply) => {
      const request = inFlight.current
      if (!request || reply.request_id !== request.id) return
      const triggerToAck = performance.now() - request.triggerAt
      if (reply.order_id) {
        setLatency({ triggerToAck, dispatch: reply.dispatch_ms, brokerReply: reply.broker_reply_ms, sdkStart: reply.sdk_start_ms })
        if (reply.type === 'ack' && reply.outcome === 'placed') onBuySubmitted(reply.order_id, side)
      }
      // Refresh broker ownership before enabling another click.
      void reload().finally(() => {
        inFlight.current = null
        setSending(false)
        if (reply.type === 'error' || reply.outcome !== 'placed') {
          setError(reply.error || reply.message || 'Buy was not accepted')
        } else {
          setNotice(`Buy submitted${reply.order_id ? ` · Order ${reply.order_id}` : ''}`)
        }
      })
    })
    socket.start()
    return () => { offState(); offMessage(); socket.stop() }
  }, [socket, reload, onBuySubmitted, side])

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (preparing || sending) return
    setPreparing(true)
    setError(null)
    setNotice(null)
    try {
      const row = await unwrap(api.POST('/api/accounts/{account_id}/manual-trading/prepare', {
        params: { path: { account_id: accountId } },
        body: {
          symbol, side, lots: Number(values.lots), stop_loss_points: Number(values.stop_loss_points),
          take_profit_points: Number(values.take_profit_points),
        },
      }))
      onPrepared(row)
      setDraft({})
      setEditingRisk(false)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setPreparing(false)
    }
  }

  function toggleRisk() {
    if (showRisk) setDraft({})
    setEditingRisk(!showRisk)
  }

  function activate() {
    if (activated || !canActivate || !prepared || inFlight.current) return
    changeActivation({ side, instanceId: prepared.instance_id, revision: prepared.revision, at: Date.now() })
    setNotice(null)
  }

  function toggleActivation() {
    if (activation && activated) changeActivation(null, activation)
    else activate()
  }

  function buy(eventTime: number) {
    if (!canTrigger || !activation || !prepared || inFlight.current || !hasTwoSidedBook(book, streaming, Date.now())) return
    checkCandleClose.current?.()
    if (!changeActivation(null, activation)) return
    const requestId = crypto.randomUUID()
    const startedAt = performance.now()
    const triggerAt = eventTime > 0 && eventTime <= startedAt ? eventTime : startedAt
    inFlight.current = { id: requestId, triggerAt }
    if (!socket.send({ action: 'buy', request_id: requestId, instance_id: prepared.instance_id, revision: prepared.revision })) {
      inFlight.current = null
      setError('Trading connection is offline')
      return
    }
    setSending(true)
    setError(null)
    setNotice(null)
    setLatency(null)
  }

  const onTradingKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
    const activationShortcut = event.key.toUpperCase() === ACTIVATE_KEYS[side]
    if (!activationShortcut && (!activated || event.key !== ' ' || event.shiftKey)) return

    const fullscreenElement = document.fullscreenElement
    if (fullscreenElement && (!panel.current || !fullscreenElement.contains(panel.current))) return
    const modal = document.querySelector('[aria-modal="true"]')
    if (modal && modal !== panel.current) return

    const control = event.target instanceof Element
      ? event.target.closest('input, textarea, select, button, a[href], summary, [contenteditable], [role="button"], [role="textbox"], [role="combobox"], [role="listbox"], [role="menuitem"]')
      : null
    if (activationShortcut) {
      if (event.repeat || (control && control !== fullscreenButton.current && !control.closest('.manual-buy-actions'))) return
      event.preventDefault()
      toggleActivation()
      activateButton.current?.focus({ preventScroll: true })
      return
    }

    // After activating, focus can still be on that same button.
    const ownControl = control !== null && (control === activateButton.current || control === triggerButton.current)
    if (!ownControl && (control || !canTrigger)) return

    event.preventDefault()
    if (!event.repeat) buy(event.timeStamp)
  })

  useEffect(() => {
    if (!canActivate) return
    const onKeyDown = (event: globalThis.KeyboardEvent) => onTradingKey(event)
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [canActivate])

  let status = activated ? 'Activated for one Buy' : `No open ${side} position · Ready to activate (${ACTIVATE_KEYS[side]})`
  if (sending) status = 'Submitting buy…'
  else if (prepared?.position) status = `Monitoring ${prepared.position} units`
  else if (prepared?.busy) status = 'Order in progress'
  else if (sideEntryBlock) status = sideEntryBlock
  else if (preparing) status = 'Preparing contract…'
  else if (!prepared?.running || changed) status = 'Prepare the contract to enable Buy'
  else if (!statusAvailable || prepared.error) status = 'Waiting for strategy status'
  else if (istDay(now) > prepared.expiry) status = 'Contract expired'
  else if (!sessionOpen) status = 'Entries open 09:15–15:20 IST on trading days'
  else if (!connected || !streaming) status = 'Connecting to trading server…'
  else if (!bbo) status = 'Waiting for a fresh bid and ask'
  else if (!activated && !brokerStatusAvailable) status = `Waiting for broker ${side} position status`

  const fullscreenLabel = fullscreen ? `Exit ${side} fullscreen` : `Fullscreen ${side} chart`
  return (
    <div ref={panel} className={`manual-chart stack tight${fullscreen === 'expanded' ? ' manual-chart-expanded' : ''}`}
      data-entry-state={activated ? (canTrigger ? 'ready' : 'waiting') : undefined}
      role={fullscreen === 'expanded' ? 'dialog' : undefined} aria-modal={fullscreen === 'expanded' || undefined}
      aria-label={fullscreen === 'expanded' ? `${side} chart fullscreen` : undefined} onKeyDown={handleExpandedKeys}>
      <div className="manual-chart-toolbar between small muted">
        {fullscreen && <span className="manual-fullscreen-symbol mono">{symbol} · {accountLabel}</span>}
        <ArrowBbo quote={book} streaming={streaming} label={`${side} best bid and offer`} />
        <div className="manual-chart-actions row">
          <span className="mono" aria-label="Last traded price">{fmtNum(quote?.ltp)}</span>
          <span>1 min · IST</span>
          {prepared?.running && (
            <button className="ghost sm" type="button" aria-expanded={showRisk}
              aria-label={showRisk ? `Close ${side} order settings` : `Edit ${side} order settings`}
              aria-controls={`manual-${side}-risk`} onClick={toggleRisk}>
              <Icon name="settings" size={14} />
              <span>SL {prepared.stop_loss_points} · TP {prepared.take_profit_points}</span>
            </button>
          )}
          <button className="ghost icon sm" type="button" ref={fullscreenButton}
            aria-label={fullscreenLabel} title={fullscreenLabel} onClick={() => void toggleFullscreen()}>
            <Icon name={fullscreen ? 'minimize' : 'maximize'} size={16} />
          </button>
        </div>
      </div>
      <CandleChart accountId={accountId} symbol={symbol} tf="1m" emaHighLow compactPriceScale showVolume={false} shortPriceLine
        emaVisibilityKey={`autotrade.manual.ema.${accountId}.${side}`}
        lastPrice={streaming ? quote?.ltp : undefined} quoteAt={quote?.at}
        onCloseBelowEmaLow={onCloseBelowEmaLow} checkCloseRef={checkCandleClose}
        liveButtonLabel={`Live ${side} chart`} measureButtonLabel={`Measure price on ${side} chart`}
        tickSize={priceSpec?.tick_size} />
      <div id={`manual-${side}-risk`} hidden={!showRisk}>
        {showRisk && <form className="manual-risk" onSubmit={(event) => void prepare(event)}>
          <label className="field">Lots
            <input type="number" min="1" step="1" required value={values.lots} disabled={preparing || sending || prepared?.busy}
              onChange={(event) => setDraft({ ...draft, lots: event.target.value })} />
          </label>
          <label className="field" title="Stop-loss points">SL
            <input aria-label="Stop-loss points" type="number" min="0.01" step="0.01" required value={values.stop_loss_points} disabled={preparing || sending || prepared?.busy}
              onChange={(event) => setDraft({ ...draft, stop_loss_points: event.target.value })} />
          </label>
          <label className="field" title="Take-profit points">TP
            <input aria-label="Take-profit points" type="number" min="0.01" step="0.01" required value={values.take_profit_points} disabled={preparing || sending || prepared?.busy}
              onChange={(event) => setDraft({ ...draft, take_profit_points: event.target.value })} />
          </label>
          <button type="submit" className="sm" aria-label={`Prepare ${side}`}
            disabled={preparing || sending || prepared?.busy || (prepared?.running && !changed)}>Prepare</button>
        </form>}
      </div>
      <div className="manual-buy-actions">
        <button type="button" className={activated ? 'primary' : ''} ref={activateButton}
          aria-keyshortcuts={ACTIVATE_KEYS[side]}
          title={`${activated ? 'Deactivate' : 'Activate'} ${side} (${ACTIVATE_KEYS[side]})`}
          disabled={!canActivate} onClick={toggleActivation}
          onKeyDown={(event) => { if (event.key === ' ' && (!activated || event.repeat)) event.preventDefault() }}>
          <span>{activated ? 'Deactivate' : 'Activate'} {side}</span>
          <kbd className="kbd" aria-hidden="true">{ACTIVATE_KEYS[side]}</kbd>
        </button>
        <button type="button" className={canTrigger ? 'buy block' : 'block'} ref={triggerButton} aria-keyshortcuts="Space"
          title="Trigger Buy (Space)" disabled={!canTrigger} onClick={(event) => buy(event.timeStamp)}>
          <span>Trigger Buy {side}{prepared && !changed ? ` · ${prepared.quantity} units` : ''}</span>
          <kbd className="kbd" aria-hidden="true">Space</kbd>
        </button>
      </div>
      <div className="manual-trade-status stack tight">
        {positionReadout}
        <div className="manual-status-feedback">
          <div className="small muted" role="status">
            {exitLabel && <><strong>{exitLabel}</strong> · </>}{status}{notice && ` · ${notice}`}
          </div>
          {latency && (
            <details className="manual-latency-details small muted">
              <summary>Latency</summary>
              <dl className="manual-latency" aria-label="Buy latency">
                <dt>Trigger to app acknowledgement</dt><dd>{latency.triggerToAck.toFixed(2)} ms</dd>
                {latency.dispatch != null && (
                  <><dt>Server to dispatch</dt><dd>{latency.dispatch.toFixed(3)} ms</dd></>
                )}
                {latency.sdkStart != null && (
                  <><dt>Server to Arrow SDK</dt><dd>{latency.sdkStart.toFixed(3)} ms</dd></>
                )}
                {latency.brokerReply != null && (
                  <><dt>Server to broker reply</dt><dd>{latency.brokerReply.toFixed(3)} ms</dd></>
                )}
              </dl>
            </details>
          )}
        </div>
        <ErrorBox error={error ?? prepared?.error} />
      </div>
    </div>
  )
}
