import { useImperativeHandle, type Ref } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { OrdersMessage } from '../api/types'
import ManualTrading from './ManualTrading'

const { get, send, book, replies, orderListener, candleCloses, staleSymbols, scrollToLive, brokerPositions, brokerOrders, reloadPositions } = vi.hoisted(() => ({
  get: vi.fn(),
  send: vi.fn((_message: { request_id: string }) => true),
  replies: new Set<(message: Record<string, unknown>) => void>(),
  orderListener: { current: null as ((message: OrdersMessage) => void) | null },
  candleCloses: new Map<string, (closedAt: number) => void>(),
  staleSymbols: new Set<string>(),
  scrollToLive: vi.fn(),
  book: { bid: 99, ask: 100, bid_quantity: 65, ask_quantity: 65, age_ms: 0 },
  brokerPositions: [] as { symbol: string; quantity: number; avg_price?: number }[],
  brokerOrders: [] as { id?: string; symbol: string; status: string }[],
  reloadPositions: vi.fn<() => void>(),
}))

vi.mock('../accounts', () => ({
  useCurrentAccount: () => ({ id: 1, broker: 'zerodha', label: 'Zerodha' }),
  brokerTitle: () => 'Zerodha',
}))
vi.mock('../auth', () => ({ useAuth: () => ({ signedOut: vi.fn() }) }))
vi.mock('../api/client', () => ({
  api: { GET: get },
  errorMessage: String,
  unwrap: (response: Promise<unknown>) => response,
}))
vi.mock('../api/socket', () => ({
  ReconnectingSocket: class {
    onState = (listener: (state: string) => void) => {
      listener('open')
      return () => {}
    }
    subscribe = (listener: (message: Record<string, unknown>) => void) => {
      replies.add(listener)
      return () => replies.delete(listener)
    }
    start = () => {}
    stop = () => {}
    send = send
  },
}))
vi.mock('../live', () => ({
  useLive: (callback: (message: OrdersMessage) => void) => { orderListener.current = callback },
}))
vi.mock('../summary', () => ({
  useSummary: () => ({ positions: { data: brokerPositions, error: null, reload: reloadPositions }, orders: { data: [...brokerOrders] } }),
}))
vi.mock('../quotes', () => ({
  useQuotes: (_account: number, symbols: string[]) => ({
    state: 'open',
    quotes: {},
    books: Object.fromEntries(symbols.map((symbol) => [symbol, {
      at: Date.now(), depth: staleSymbols.has(symbol) ? { ...book, age_ms: 2_000 } : book,
    }])),
  }),
}))
vi.mock('./Market', () => ({
  CandleChart: ({ symbol, ema9, liveButtonLabel, onCloseBelowEmaLow, checkCloseRef }: {
    symbol: string; ema9: boolean; liveButtonLabel?: string
    onCloseBelowEmaLow: (closedAt: number) => void; checkCloseRef: Ref<() => void>
  }) => {
    useImperativeHandle(checkCloseRef, () => () => {}, [])
    candleCloses.set(symbol, onCloseBelowEmaLow)
    return (
      <div data-testid={symbol}>
        {ema9 ? 'High, low, and close EMAs' : 'Missing EMAs'}
        {liveButtonLabel && <button aria-label={liveButtonLabel} onClick={() => scrollToLive(symbol)}>Live</button>}
      </div>
    )
  },
}))

afterEach(() => {
  localStorage.clear()
  candleCloses.clear()
  staleSymbols.clear()
  brokerPositions.length = 0
  brokerOrders.length = 0
  reloadPositions.mockReset()
  orderListener.current = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('requires activation for each fullscreen Buy and blocks a stale BBO', async () => {
  vi.setSystemTime(new Date('2027-01-04T10:00:00+05:30'))
  const contract = {
    lots: 1, stop_loss_points: 6, take_profit_points: 8, expiry: '2027-01-07',
    running: true, busy: false, position: 0, error: null, quantity: 65,
  }
  const pe = 'NSE:NIFTY2710724000PE'
  const ce = 'NSE:NIFTY2710724000CE'
  staleSymbols.add(pe)
  get.mockResolvedValue([
    { ...contract, side: 'PE', symbol: pe, instance_id: 11, revision: 'put-settings' },
    { ...contract, side: 'CE', symbol: ce, instance_id: 12, revision: 'call-settings' },
  ])
  localStorage.setItem('autotrade.manual.1.PE', pe)
  localStorage.setItem('autotrade.manual.1.CE', ce)
  render(<ManualTrading />)

  expect(screen.getByTestId(pe)).toHaveTextContent('High, low, and close EMAs')
  expect(screen.getByTestId(ce)).toHaveTextContent('High, low, and close EMAs')
  fireEvent.click(screen.getByRole('button', { name: 'Live PE chart' }))
  expect(scrollToLive).toHaveBeenCalledExactlyOnceWith(pe)
  const buyCe = await screen.findByRole('button', { name: 'Trigger Buy CE · 65 units' })
  await waitFor(() => expect(screen.getByRole('button', { name: 'Activate CE' })).toBeEnabled())
  expect(buyCe).toBeDisabled()
  expect(buyCe).not.toHaveClass('buy')
  expect(buyCe.closest('.manual-chart')).not.toHaveAttribute('data-entry-state')
  fireEvent.keyDown(window, { key: ' ' })
  const inactiveActivateCe = screen.getByRole('button', { name: 'Activate CE' })
  expect(within(inactiveActivateCe).getByText('C')).toBeVisible()
  expect(within(buyCe).getByText('Space')).toBeVisible()
  expect(fireEvent.keyDown(inactiveActivateCe, { key: ' ' })).toBe(false)
  expect(inactiveActivateCe).toHaveAccessibleName('Activate CE')
  expect(send).not.toHaveBeenCalled()
  fireEvent.click(buyCe)
  expect(screen.queryByLabelText('Stop-loss points')).not.toBeInTheDocument()
  const editCe = screen.getByRole('button', { name: 'Edit CE order settings' })
  expect(editCe).toHaveTextContent('SL 6 · TP 8')
  fireEvent.click(editCe)
  expect(screen.getByLabelText('Stop-loss points')).toHaveValue(6)
  expect(screen.getByLabelText('Take-profit points')).toHaveValue(8)
  fireEvent.click(screen.getByRole('button', { name: 'Close CE order settings' }))
  expect(screen.queryByLabelText('Stop-loss points')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Trigger Buy PE · 65 units' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'Fullscreen PE chart' }))
  const peFullscreen = screen.getByRole('dialog', { name: 'PE chart fullscreen' })
  const activatePe = within(peFullscreen).getByRole('button', { name: 'Activate PE' })
  fireEvent.keyDown(window, { key: 'c' })
  expect(inactiveActivateCe).toHaveAccessibleName('Activate CE')
  const exitPe = within(peFullscreen).getByRole('button', { name: 'Exit PE fullscreen' })
  fireEvent.keyDown(exitPe, { key: 'p' })
  expect(activatePe).toHaveAccessibleName('Deactivate PE')
  expect(within(activatePe).getByText('P')).toBeVisible()
  const staleBuyPe = within(peFullscreen).getByRole('button', { name: 'Trigger Buy PE · 65 units' })
  expect(staleBuyPe).toBeDisabled()
  expect(peFullscreen).toHaveAttribute('data-entry-state', 'waiting')
  expect(within(staleBuyPe).getByText('Space')).toBeVisible()
  expect(staleBuyPe).not.toHaveClass('buy')
  expect(buyCe).toBeDisabled()
  fireEvent.keyDown(activatePe, { key: ' ' })
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(within(peFullscreen).getByRole('button', { name: 'Exit PE fullscreen' }), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Fullscreen CE chart' }))
  const ceFullscreen = screen.getByRole('dialog', { name: 'CE chart fullscreen' })
  fireEvent.click(within(ceFullscreen).getByRole('button', { name: 'Live CE chart' }))
  expect(scrollToLive.mock.calls).toEqual([[pe], [ce]])
  expect(within(ceFullscreen).getByRole('button', { name: 'Trigger Buy CE · 65 units' })).toBe(buyCe)
  expect(send).not.toHaveBeenCalled()

  const activateCe = within(ceFullscreen).getByRole('button', { name: 'Activate CE' })
  fireEvent.keyDown(window, { key: 'c' })
  expect(buyCe).toBeEnabled()
  expect(buyCe).toHaveClass('buy')
  expect(ceFullscreen).toHaveAttribute('data-entry-state', 'ready')
  expect(peFullscreen).not.toHaveAttribute('data-entry-state')
  expect(activatePe).toHaveAccessibleName('Activate PE')
  act(() => candleCloses.get(ce)?.(Date.now() - 60_000))
  expect(buyCe).toBeEnabled()
  act(() => candleCloses.get(ce)?.(Date.now()))
  expect(buyCe).toBeDisabled()
  expect(ceFullscreen).not.toHaveAttribute('data-entry-state')
  expect(activateCe).toHaveAccessibleName('Activate CE')

  for (const reason of ['Manual trading stop-loss', 'Manual trading take-profit']) {
    fireEvent.click(activateCe)
    expect(buyCe).toBeEnabled()
    act(() => orderListener.current?.({
      type: 'strategy_signal', account_id: 1,
      signal: {
        id: 1, instance_id: 12, at: new Date().toISOString(), symbol: ce, side: 'SELL',
        quantity: 65, price: 100, reason, outcome: 'placed', message: null, order_id: null, timings: {},
      },
    }))
    expect(buyCe).toBeDisabled()
  }

  fireEvent.click(activateCe)
  expect(buyCe).toBeEnabled()
  fireEvent.click(activateCe)
  expect(buyCe).toBeDisabled()
  fireEvent.click(activateCe)
  expect(send).not.toHaveBeenCalled()

  fireEvent.click(within(ceFullscreen).getByRole('button', { name: 'Edit CE order settings' }))
  fireEvent.keyDown(within(ceFullscreen).getByLabelText('Lots'), { key: ' ' })
  fireEvent.click(within(ceFullscreen).getByRole('button', { name: 'Close CE order settings' }))
  fireEvent.keyDown(activateCe, { key: ' ', repeat: true })
  fireEvent.keyDown(activateCe, { key: ' ', ctrlKey: true })
  expect(send).not.toHaveBeenCalled()

  fireEvent.keyDown(activateCe, { key: ' ' })
  fireEvent.keyDown(window, { key: ' ' })
  fireEvent.click(buyCe)
  expect(activateCe).toHaveAccessibleName('Activate CE')
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith({
    action: 'buy', instance_id: 12, revision: 'call-settings', request_id: expect.any(String),
  })
  act(() => replies.forEach((reply) => reply({
    type: 'ack', outcome: 'placed', order_id: 'broker-1', request_id: send.mock.calls[0][0].request_id,
    dispatch_ms: 0.3, broker_reply_ms: 32,
  })))
  const latency = await screen.findByText('Latency')
  expect(latency.closest('details')).not.toHaveAttribute('open')
  fireEvent.click(latency)
  expect(latency.closest('details')).toHaveAttribute('open')
  expect(screen.getByText('Trigger to app acknowledgement')).toBeVisible()
  expect(screen.getByText('0.300 ms')).toBeInTheDocument()
  expect(screen.getByText('32.000 ms')).toBeInTheDocument()
  expect(screen.queryByText('Server to Arrow SDK')).not.toBeInTheDocument()
  await waitFor(() => expect(activateCe).toBeEnabled())
  expect(buyCe).toBeDisabled()
  fireEvent.click(within(ceFullscreen).getByRole('button', { name: 'Exit CE fullscreen' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('prefills the stop-loss and take-profit for an unprepared contract', async () => {
  get.mockResolvedValue([])
  localStorage.setItem('autotrade.manual.1.CE', 'NFO:NIFTY2710724000CE')
  render(<ManualTrading />)

  await waitFor(() => expect(get).toHaveBeenCalled())
  expect(screen.getByLabelText('Stop-loss points')).toHaveValue(5)
  expect(screen.getByLabelText('Take-profit points')).toHaveValue(20)
})

it('compacts the contract search after loading and opens it when changing the contract', async () => {
  get.mockResolvedValue([])
  render(<ManualTrading />)
  expect(screen.queryByText('Live account.')).not.toBeInTheDocument()

  const first = 'NFO:NIFTY2710724000CE'
  const second = 'NFO:NIFTY2710724100CE'
  fireEvent.change(screen.getByPlaceholderText('Search CE contracts'), { target: { value: first } })
  fireEvent.click(screen.getByRole('button', { name: 'Load CE' }))
  expect(screen.queryByPlaceholderText('Search CE contracts')).not.toBeInTheDocument()
  expect(screen.getByTestId(first)).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Change CE contract' }))
  expect(screen.getByPlaceholderText('Search CE contracts')).toHaveValue(first)
  fireEvent.change(screen.getByPlaceholderText('Search CE contracts'), { target: { value: second } })
  fireEvent.click(screen.getByRole('button', { name: 'Load CE' }))
  expect(screen.queryByPlaceholderText('Search CE contracts')).not.toBeInTheDocument()
  expect(screen.queryByTestId(first)).not.toBeInTheDocument()
  expect(screen.getByTestId(second)).toBeInTheDocument()
  await waitFor(() => expect(get).toHaveBeenCalled())
})

it('refreshes the positions together and clears the green dot when a side closes', async () => {
  vi.useFakeTimers()
  get.mockResolvedValue([])
  const pe = 'NFO:NIFTY2710724000PE'
  const ce = 'NFO:NIFTY2710724200CE'
  localStorage.setItem('autotrade.manual.1.PE', pe)
  localStorage.setItem('autotrade.manual.1.CE', 'NFO:NIFTY2710724000CE')
  brokerPositions.push({ symbol: pe, quantity: 65, avg_price: 99.5 })
  reloadPositions.mockImplementationOnce(() => {
    brokerPositions.splice(0, 1, { symbol: pe, quantity: 0, avg_price: 99.5 }, { symbol: ce, quantity: 130, avg_price: 120 })
  })
  const { rerender, unmount } = render(<ManualTrading />)
  const put = screen.getByRole('region', { name: 'Active PE position' })
  const call = screen.getByRole('region', { name: 'Active CE position' })
  expect(put.querySelector('.dot')).toHaveClass('good')
  expect(put).toHaveTextContent(`${pe} · 65 units long · Avg 99.50`)
  expect(call).toHaveTextContent('No open position')

  await act(async () => vi.advanceTimersByTimeAsync(19_999))
  expect(reloadPositions).not.toHaveBeenCalled()
  await act(async () => vi.advanceTimersByTimeAsync(1))
  expect(reloadPositions).toHaveBeenCalledTimes(1)
  rerender(<ManualTrading />)
  expect(put.querySelector('.dot')).not.toHaveClass('good')
  expect(put).toHaveTextContent('No open position')
  expect(call.querySelector('.dot')).toHaveClass('good')
  expect(call).toHaveTextContent(`${ce} · 130 units long · Avg 120.00`)

  unmount()
  await act(async () => vi.advanceTimersByTimeAsync(20_000))
  expect(reloadPositions).toHaveBeenCalledTimes(1)
})

it('blocks activation only on the side of an existing position or pending order', async () => {
  vi.setSystemTime(new Date('2027-01-04T10:00:00+05:30'))
  const contract = {
    lots: 1, stop_loss_points: 5, take_profit_points: 20, expiry: '2027-01-07',
    running: true, busy: false, position: 0, error: null, quantity: 65,
  }
  const pe = 'NFO:NIFTY2710724000PE'
  const ce = 'NFO:NIFTY2710724000CE'
  get.mockResolvedValue([
    { ...contract, side: 'PE', symbol: pe, instance_id: 21, revision: 'put-settings' },
    { ...contract, side: 'CE', symbol: ce, instance_id: 22, revision: 'call-settings' },
  ])
  localStorage.setItem('autotrade.manual.1.PE', pe)
  localStorage.setItem('autotrade.manual.1.CE', ce)
  brokerPositions.push({ symbol: 'NFO:NIFTY2710724200CE', quantity: 130 })
  const { rerender } = render(<ManualTrading />)

  const activateCe = screen.getByRole('button', { name: 'Activate CE' })
  const activatePe = screen.getByRole('button', { name: 'Activate PE' })
  await waitFor(() => expect(activatePe).toBeEnabled())
  expect(activateCe).toBeDisabled()
  expect(screen.getByText('A CE position is already open on this account')).toBeInTheDocument()
  fireEvent.keyDown(window, { key: 'c' })
  fireEvent.keyDown(window, { key: ' ' })
  expect(send).not.toHaveBeenCalled()

  brokerPositions[0].quantity = 0
  brokerOrders.push({ symbol: 'NFO:NIFTY07JAN27P24200', status: 'OPEN' })
  rerender(<ManualTrading />)
  expect(activateCe).toBeEnabled()
  expect(activatePe).toBeDisabled()
  expect(screen.getByText('A PE order is already in progress on this account')).toBeInTheDocument()
})

function mockFillAudio() {
  const playTone = vi.fn<(hz: number) => void>()
  vi.stubGlobal('AudioContext', class {
    state = 'running'
    currentTime = 1
    close = async () => {}
    createOscillator() {
      const frequency = { value: 0 }
      return { frequency, connect: vi.fn(), start: () => playTone(frequency.value), stop: vi.fn() }
    }
    createGain() {
      return { gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() }, connect: vi.fn() }
    }
  })
  return playTone
}

it.each([{ side: 'PE', frequency: 523 }, { side: 'CE', frequency: 880 }])(
  'plays a double beep once when a manual $side Buy fully fills', async ({ side, frequency }) => {
    vi.setSystemTime(new Date('2027-01-04T10:00:00+05:30'))
    const playTone = mockFillAudio()
    const symbol = `NFO:NIFTY2710724000${side}`
    localStorage.setItem(`autotrade.manual.1.${side}`, symbol)
    get.mockResolvedValue([{
      symbol, side, instance_id: 22, revision: 'buy-test-settings',
      lots: 1, stop_loss_points: 5, take_profit_points: 20, expiry: '2027-01-07',
      running: true, busy: false, position: 0, error: null, quantity: 65,
    }])
    brokerOrders.push({ id: 'other-buy', symbol, status: 'FILLED' })
    const { rerender } = render(<ManualTrading />)
    const activate = screen.getByRole('button', { name: `Activate ${side}` })
    await waitFor(() => expect(activate).toBeEnabled())
    fireEvent.click(activate)
    fireEvent.click(screen.getByRole('button', { name: `Trigger Buy ${side} · 65 units` }))
    const requestId = send.mock.calls[0][0].request_id
    const ack = { type: 'ack', request_id: requestId, outcome: 'placed', order_id: 'manual-buy' }
    await act(async () => { for (const listener of replies) listener(ack) })
    expect(playTone).not.toHaveBeenCalled()

    // A partial fill remains OPEN even when some units appear in Positions.
    brokerOrders.push({ id: 'manual-buy', symbol, status: 'OPEN' })
    brokerPositions.push({ symbol, quantity: 20 })
    rerender(<ManualTrading />)
    expect(playTone).not.toHaveBeenCalled()

    brokerOrders[1].status = 'FILLED'
    rerender(<ManualTrading />)
    expect(playTone.mock.calls).toEqual([[frequency], [frequency]])

    act(() => orderListener.current?.({
      type: 'strategy_signal', account_id: 1,
      signal: {
        id: 1, instance_id: 22, at: new Date().toISOString(), symbol, side: 'BUY',
        quantity: 65, price: 100, reason: 'Manual option buy', outcome: 'placed',
        message: null, order_id: 'manual-buy', timings: {},
      },
    }))
    expect(playTone).toHaveBeenCalledTimes(2)
  },
)

it.each([
  { hit: 'TP', reason: 'take-profit', side: 'CE', key: 'C', frequency: 880, other: 'PE' },
  { hit: 'SL', reason: 'stop-loss', side: 'PE', key: 'P', frequency: 523, other: 'CE' },
])('alerts once when the $side $hit exit is fully closed', async ({ hit, reason, side, key, frequency, other }) => {
  vi.setSystemTime(new Date('2027-01-04T10:00:00+05:30'))
  const playTone = mockFillAudio()
  const symbol = `NFO:NIFTY2710724000${side}`
  localStorage.setItem(`autotrade.manual.1.${side}`, symbol)
  get.mockResolvedValue([{
    symbol, side, instance_id: 22, revision: 'exit-test-settings',
    lots: 1, stop_loss_points: 5, take_profit_points: 20, expiry: '2027-01-07',
    running: true, busy: false, position: 0, error: null, quantity: 65,
  }])
  brokerPositions.push({ symbol, quantity: 65 }, { symbol: `NFO:NIFTY2710724000${other}`, quantity: 65 })
  brokerOrders.push({ id: 'exit-1', symbol, status: 'OPEN' })
  const { rerender } = render(<ManualTrading />)
  await screen.findByRole('button', { name: `Trigger Buy ${side} · 65 units` })
  fireEvent.keyDown(window, { key: 'Tab' })

  const exit: OrdersMessage = {
    type: 'strategy_signal', account_id: 1,
    signal: {
      id: 1, instance_id: 22, at: new Date().toISOString(), symbol, side: 'SELL',
      quantity: 65, price: 100, reason: `Manual trading ${reason}`, outcome: 'placed',
      message: null, order_id: 'exit-1', timings: {},
    },
  }
  act(() => orderListener.current?.(exit))
  const status = screen.getByRole('status')
  const activate = screen.getByRole('button', { name: `Activate ${side}` })
  expect(status).toHaveTextContent(`${hit} hit · A ${side} position is already open`)
  expect(activate).toBeDisabled()
  expect(playTone).not.toHaveBeenCalled()

  brokerOrders[0].status = 'FILLED'
  rerender(<ManualTrading />)
  expect(status).toHaveTextContent(`${hit} hit · Exit filled`)
  expect(activate).toBeDisabled()
  expect(playTone).not.toHaveBeenCalled()

  brokerPositions.shift()
  brokerOrders.push({ id: 'pending-2', symbol, status: 'OPEN' })
  rerender(<ManualTrading />)
  expect(activate).toBeDisabled()
  expect(playTone).not.toHaveBeenCalled()

  brokerOrders.pop()
  rerender(<ManualTrading />)
  expect(status).toHaveTextContent(`No open ${side} position · Ready to activate (${key})`)
  expect(activate).toBeEnabled()
  expect(screen.getByRole('button', { name: `Trigger Buy ${side} · 65 units` })).toBeDisabled()
  expect(playTone).toHaveBeenCalledExactlyOnceWith(frequency)
  act(() => orderListener.current?.(exit))
  expect(playTone).toHaveBeenCalledTimes(1)
})

it('toggles PE and CE using P and C and sends Space only to the active side', async () => {
  vi.setSystemTime(new Date('2027-01-04T10:00:00+05:30'))
  const contract = {
    lots: 1, stop_loss_points: 5, take_profit_points: 20, expiry: '2027-01-07',
    running: true, busy: false, position: 0, error: null, quantity: 65,
  }
  const pe = 'NFO:NIFTY2710724000PE'
  const ce = 'NFO:NIFTY2710724000CE'
  get.mockResolvedValue([
    { ...contract, side: 'PE', symbol: pe, instance_id: 21, revision: 'put-settings' },
    { ...contract, side: 'CE', symbol: ce, instance_id: 22, revision: 'call-settings' },
  ])
  localStorage.setItem('autotrade.manual.1.PE', pe)
  localStorage.setItem('autotrade.manual.1.CE', ce)
  render(<ManualTrading />)

  const activatePe = screen.getByRole('button', { name: 'Activate PE' })
  const activateCe = screen.getByRole('button', { name: 'Activate CE' })
  await waitFor(() => expect(activatePe).toBeEnabled())

  fireEvent.click(screen.getByRole('button', { name: 'Edit PE order settings' }))
  fireEvent.keyDown(screen.getByLabelText('Lots'), { key: 'p' })
  fireEvent.click(screen.getByRole('button', { name: 'Close PE order settings' }))
  fireEvent.keyDown(window, { key: 'c', ctrlKey: true })
  expect(activatePe).toHaveAccessibleName('Activate PE')
  expect(activateCe).toHaveAccessibleName('Activate CE')

  fireEvent.keyDown(window, { key: 'C', shiftKey: true })
  expect(activateCe).toHaveAccessibleName('Deactivate CE')
  expect(activateCe).toHaveFocus()
  fireEvent.keyDown(activateCe, { key: 'c' })
  expect(activateCe).toHaveAccessibleName('Activate CE')
  expect(screen.getByRole('button', { name: /Trigger Buy CE/ })).toBeDisabled()
  fireEvent.keyDown(activateCe, { key: ' ' })
  expect(send).not.toHaveBeenCalled()
  fireEvent.keyDown(activateCe, { key: 'c' })
  expect(activateCe).toHaveAccessibleName('Deactivate CE')

  fireEvent.keyDown(activateCe, { key: 'p' })
  expect(activateCe).toHaveAccessibleName('Activate CE')
  expect(activatePe).toHaveAccessibleName('Deactivate PE')
  expect(activatePe).toHaveFocus()
  fireEvent.keyDown(activatePe, { key: 'p', repeat: true })
  expect(activatePe).toHaveAccessibleName('Deactivate PE')
  fireEvent.keyDown(activatePe, { key: 'p' })
  expect(activatePe).toHaveAccessibleName('Activate PE')
  expect(screen.getByRole('button', { name: /Trigger Buy PE/ })).toBeDisabled()
  fireEvent.keyDown(activatePe, { key: ' ' })
  expect(send).not.toHaveBeenCalled()

  fireEvent.keyDown(activatePe, { key: 'p' })
  fireEvent.keyDown(activatePe, { key: ' ' })
  fireEvent.keyDown(window, { key: 'p', repeat: true })
  fireEvent.keyDown(window, { key: ' ' })
  expect(activatePe).toHaveAccessibleName('Activate PE')
  expect(send).toHaveBeenCalledExactlyOnceWith({
    action: 'buy', instance_id: 21, revision: 'put-settings', request_id: expect.any(String),
  })
})
