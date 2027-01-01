import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Candle } from '../api/types'
import Backtesting from './Backtesting'

const { get } = vi.hoisted(() => ({ get: vi.fn() }))

vi.mock('../accounts', () => ({ useCurrentAccount: () => ({ id: 7, label: 'Broker', broker: 'zerodha' }) }))
vi.mock('../api/client', () => ({ api: { GET: get }, unwrap: (response: unknown) => response }))
vi.mock('../components/Page', () => ({ Page: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }))
vi.mock('../components/InstrumentInput', () => ({ InstrumentInput: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
  <input aria-label="Replay instrument" value={value} onChange={(event) => onChange(event.target.value)} />
) }))
vi.mock('./Market', async (importOriginal) => ({
  ...await importOriginal<typeof import('./Market')>(),
  CandleChart: ({ historicalCandles, emaHighLow, showVolume, tf }: { historicalCandles: Candle[]; emaHighLow: boolean; showVolume: boolean; tf: string }) => (
    <div aria-label="Replay chart" role="img" data-timeframe={tf}>
      {emaHighLow && 'EMA 9 High / Low'}{showVolume ? ' with volume' : ''}
      <span>{historicalCandles.map((candle) => candle.time).join(', ')}</span>
    </div>
  ),
}))

afterEach(() => { vi.useRealTimers(); get.mockReset() })

it.each([
  { range: { high: 125, low: 94 }, exit: 'SL hit · Simulated exit at 95.00' },
  { range: { high: 125, low: 98 }, exit: 'TP hit · Simulated exit at 120.00' },
])('replays one chart and simulates the next-open entry and $exit', async ({ range, exit }) => {
  vi.setSystemTime(new Date('2027-01-05T16:00:00+05:30'))
  const symbol = 'NFO:NIFTY2710724000CE'
  const opening = '2027-01-04T09:15:00+05:30'
  const next = '2027-01-04T09:16:00+05:30'
  const last = '2027-01-04T09:17:00+05:30'
  const bar = { open: 100, high: 101, low: 99, close: 100, volume: 1 }
  get.mockImplementation(async (path: string) => path.endsWith('/tick-size') ? { tick_size: 0.05 } : [
    { ...bar, time: '2026-12-31T15:29:00+05:30' },
    { ...bar, time: opening, close: 105 },
    { ...bar, time: next, ...range },
    { ...bar, time: last },
  ])
  render(<Backtesting />)
  fireEvent.click(screen.getByRole('button', { name: 'Change replay selection' }))
  fireEvent.change(screen.getByLabelText('Replay instrument'), { target: { value: symbol } })
  fireEvent.change(screen.getByLabelText('Replay date'), { target: { value: '2027-01-04' } })
  fireEvent.click(screen.getByRole('button', { name: 'Load replay' }))

  const chart = await screen.findByRole('img', { name: 'Replay chart' })
  expect(screen.queryByLabelText('Replay date')).not.toBeInTheDocument()
  const change = screen.getByRole('button', { name: 'Change replay selection' })
  fireEvent.click(change)
  expect(screen.getByLabelText('Replay instrument')).toHaveValue(symbol)
  expect(screen.getByLabelText('Replay date')).toHaveValue('2027-01-04')
  expect(screen.getByRole('img', { name: 'Replay chart' })).toBe(chart)
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByLabelText('Replay date')).not.toBeInTheDocument()
  expect(screen.getByRole('img', { name: 'Replay chart' })).toBe(chart)
  expect(chart).toHaveTextContent('EMA 9 High / Low')
  expect(chart).not.toHaveTextContent('with volume')
  expect(chart).toHaveTextContent(opening)
  expect(chart).not.toHaveTextContent(next)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(screen.queryByText('No open simulated position')).not.toBeInTheDocument()
  const settings = screen.getByRole('button', { name: 'SL 5 · TP 20' })
  expect(within(settings.parentElement!).getByText(/0 closed/)).toBeVisible()
  fireEvent.click(settings)
  fireEvent.change(screen.getByLabelText('SL points'), { target: { value: '100' } })
  expect(settings).toHaveTextContent('SL 5 · TP 20')
  fireEvent.click(settings)
  fireEvent.click(settings)
  expect(screen.getByLabelText('SL points')).toHaveValue(5)
  fireEvent.change(screen.getByLabelText('Units'), { target: { value: '2' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  expect(screen.queryByLabelText('Units')).not.toBeInTheDocument()
  fireEvent.click(settings)
  expect(screen.getByLabelText('Units')).toHaveValue(2)
  fireEvent.click(settings)
  expect(screen.getAllByRole('img', { name: 'Replay chart' })).toHaveLength(1)
  expect(get).toHaveBeenCalledWith('/api/accounts/{account_id}/market/candles', expect.objectContaining({
    params: { path: { account_id: 7 }, query: { symbol, resolution: '1', start: '2026-12-28', end: '2027-01-04' } },
  }))

  fireEvent.click(screen.getByRole('button', { name: 'Fullscreen backtesting chart' }))
  const fullscreen = screen.getByRole('dialog', { name: 'Backtesting chart fullscreen' })
  const buy = within(fullscreen).getByRole('button', { name: 'Simulate Buy CE' })
  expect(buy).toBeDisabled()
  fireEvent.keyDown(window, { key: 'c' })
  expect(buy).toBeEnabled()
  fireEvent.keyDown(window, { key: ' ' })
  expect(screen.getByRole('status')).toHaveTextContent('Buy queued for the next candle open')
  expect(chart).not.toHaveTextContent(next)

  const nextCandle = within(fullscreen).getByRole('button', { name: 'Next candle' })
  expect(nextCandle).toHaveClass('buy')
  fireEvent.click(nextCandle)
  expect(screen.getByRole('status')).toHaveTextContent(exit)
  const tradeSummary = within(settings.parentElement!).getByText(/1 closed/)
  expect(tradeSummary).toBeVisible()
  fireEvent.click(tradeSummary)
  expect(screen.getByText(/100.00 → (95|120).00/)).toBeVisible()
  expect(chart).toHaveTextContent(next)
  expect(chart).not.toHaveTextContent(last)
  expect(buy).toBeDisabled()

  fireEvent.click(within(fullscreen).getByRole('button', { name: 'Reset replay' }))
  expect(screen.getByRole('img', { name: 'Replay chart' })).not.toHaveTextContent(next)
  expect(screen.getByText(/0 closed/)).toBeInTheDocument()
})

it('switches timeframe without advancing the replay and processes each minute through the next bar', async () => {
  vi.setSystemTime(new Date('2027-01-05T16:00:00+05:30'))
  const time = (minute: number) => `2027-01-04T09:${minute}:00+05:30`
  get.mockImplementation(async (path: string) => path.endsWith('/tick-size') ? { tick_size: 0.05 } :
    Array.from({ length: 11 }, (_, index) => ({
      open: 100, high: 101, low: index === 7 ? 94 : 99, close: 100, volume: 1, time: time(index + 15),
    })),
  )
  render(<Backtesting />)
  fireEvent.click(screen.getByRole('button', { name: 'Change replay selection' }))
  fireEvent.change(screen.getByLabelText('Replay instrument'), { target: { value: 'NFO:NIFTY2710724000PE' } })
  fireEvent.change(screen.getByLabelText('Replay date'), { target: { value: '2027-01-04' } })
  fireEvent.click(screen.getByRole('button', { name: 'Load replay' }))
  await screen.findByRole('img', { name: 'Replay chart' })
  const next = screen.getByRole('button', { name: 'Next candle' })
  fireEvent.click(next)

  fireEvent.change(screen.getByLabelText('Replay timeframe'), { target: { value: '5m' } })
  const chart = screen.getByRole('img', { name: 'Replay chart' })
  expect(chart).toHaveAttribute('data-timeframe', '5m')
  expect(chart).toHaveTextContent(time(16))
  expect(chart).not.toHaveTextContent(time(17))

  fireEvent.click(next)
  expect(chart).toHaveTextContent(time(19))
  expect(chart).not.toHaveTextContent(time(20))
  fireEvent.click(screen.getByRole('button', { name: 'Activate PE' }))
  fireEvent.click(screen.getByRole('button', { name: 'Simulate Buy PE' }))
  fireEvent.click(next)
  expect(chart).toHaveTextContent(time(24))
  expect(chart).not.toHaveTextContent(time(25))
  expect(screen.getByRole('status')).toHaveTextContent('SL hit · Simulated exit at 95.00')
  expect(screen.getByText('Candle 2 of 3')).toBeInTheDocument()
})

it('opens the latest NIFTY 50 session with completed candles and honors an explicit date', async () => {
  vi.setSystemTime(new Date('2027-01-04T09:15:30+05:30'))
  const unfinished = '2027-01-04T09:15:00+05:30'
  const latest = '2026-12-31T09:15:00+05:30'
  const earlier = '2026-12-30T09:15:00+05:30'
  const bar = { open: 100, high: 101, low: 99, close: 100, volume: 1 }
  get.mockResolvedValue([{ ...bar, time: earlier }, { ...bar, time: latest }, { ...bar, time: unfinished }])
  render(<Backtesting />)

  const defaultChart = await screen.findByRole('img', { name: 'Replay chart' })
  expect(defaultChart).toHaveTextContent(latest)
  expect(defaultChart).not.toHaveTextContent(unfinished)
  const endpoint = '/api/accounts/{account_id}/market/candles'
  const requestFor = (start: string, end: string) => ({
    params: { path: { account_id: 7 }, query: { symbol: 'NSE:NIFTY 50', resolution: '1', start, end } },
  })
  expect(get).toHaveBeenCalledExactlyOnceWith(endpoint, requestFor('2026-12-21', '2027-01-04'))
  fireEvent.click(screen.getByRole('button', { name: 'Go to date' }))
  const date = screen.getByLabelText('Replay date')
  expect(date).toHaveValue('2026-12-31')
  expect(screen.queryByLabelText('Replay instrument')).not.toBeInTheDocument()
  fireEvent.change(date, { target: { value: '2026-12-30' } })
  fireEvent.click(screen.getByRole('button', { name: 'Go' }))

  const chart = await screen.findByRole('img', { name: 'Replay chart' })
  expect(chart).toHaveTextContent(earlier)
  expect(chart).not.toHaveTextContent(latest)
  expect(get).toHaveBeenLastCalledWith(endpoint, requestFor('2026-12-23', '2026-12-30'))
  expect(screen.queryByLabelText('Replay date')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Go to date' }))
  fireEvent.change(screen.getByLabelText('Replay date'), { target: { value: '2027-01-02' } })
  fireEvent.click(screen.getByRole('button', { name: 'Go' }))
  expect(await screen.findByText(/No one-minute candles returned.*2027-01-02/)).toBeVisible()
  expect(screen.queryByRole('img', { name: 'Replay chart' })).not.toBeInTheDocument()
})
