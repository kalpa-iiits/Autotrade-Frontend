import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import type { Account, CatalogStrategy, Performance, TesterStats } from '../api/types'
import { loadOptionExpiries, loadPerformance, searchInstruments } from '../strategies'
import StrategyTester from './StrategyTester'

vi.mock(import('../strategies'), async (importOriginal) => ({
  ...await importOriginal(),
  searchInstruments: vi.fn(),
  loadPerformance: vi.fn(),
  loadOptionExpiries: vi.fn(),
}))

it('starts the long-only NIFTY tester at 65 units and applies an edited quantity', async () => {
  const account = { id: 7, broker: 'paper' } as Account
  const strategy = {
    key: 'nifty-ema200-tp28', default_timeframe: '5s', timeframes: ['5s'],
    backtest_spot_five_second: true,
    backtest_fixed_quantity: 65, backtest_fixed_size_only: true, backtest_quantity_locked: false,
  } as CatalogStrategy
  render(<MemoryRouter><StrategyTester s={strategy} account={account} /></MemoryRouter>)

  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[7]).toBe(65))
  fireEvent.click(screen.getByRole('button', { name: /65 units per trade/ }))
  const quantity = screen.getByRole('textbox', { name: 'Units per trade' })
  expect(quantity).toHaveValue('65')
  fireEvent.change(quantity, { target: { value: '130' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[7]).toBe(130))
  expect(screen.getByRole('button', { name: /130 units per trade/ })).toBeInTheDocument()
})

it('lets the long-only tester replay the selected instrument', async () => {
  const account = { id: 7, broker: 'zerodha' } as Account
  const strategy = {
    key: 'nifty-ema200-tp28', default_timeframe: '5s', timeframes: ['5s'], backtest_spot_five_second: true,
  } as CatalogStrategy
  const symbol = 'NFO:NIFTY26DEC25200CE'
  vi.mocked(searchInstruments).mockResolvedValue([
    { symbol, ticker: 'NIFTY', name: 'NIFTY December 25200 CE', kind: 'option' },
  ])
  render(<MemoryRouter><StrategyTester s={strategy} account={account} /></MemoryRouter>)

  const input = screen.getByRole('combobox', { name: 'Instrument' })
  expect(input).toHaveValue('NSE:NIFTY 50')
  fireEvent.focus(input)
  fireEvent.click(await screen.findByRole('option', { name: /25200 CE/ }))
  expect(screen.getByRole('combobox', { name: 'Instrument' })).toHaveValue(symbol)
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[2]).toBe(symbol))
})

it('applies edited EMA and take-profit settings to both spot and options replays', async () => {
  const account = { id: 7, broker: 'paper' } as Account
  const strategy = {
    key: 'nifty-ema200-tp28', default_timeframe: '5s', timeframes: ['5s'],
    take_profit_points: 28, ema_length: 200, backtest_spot_five_second: true, backtest_weekly_options: true,
    backtest_fixed_quantity: 65, backtest_option_symbol: 'NSE:NIFTY50-INDEX',
  } as CatalogStrategy
  vi.mocked(loadOptionExpiries).mockResolvedValue([])
  render(<MemoryRouter><StrategyTester s={strategy} account={account} /></MemoryRouter>)

  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8]).toEqual({ take_profit_points: 28, ema_length: 200 }))
  fireEvent.click(screen.getByRole('button', { name: 'TP 28 points' }))
  const target = screen.getByRole('spinbutton', { name: 'Take profit per trade (points)' })
  expect(target).toHaveValue(28)
  fireEvent.change(target, { target: { value: '42.5' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8]).toEqual({ take_profit_points: 42.5, ema_length: 200 }))

  fireEvent.click(screen.getByRole('button', { name: /^EMA 200$/ }))
  const length = screen.getByRole('spinbutton', { name: 'EMA length (candles)' })
  expect(length).toHaveValue(200)
  fireEvent.change(length, { target: { value: '50' } })
  fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8]).toEqual({ take_profit_points: 42.5, ema_length: 50 }))

  fireEvent.click(screen.getByRole('button', { name: 'Options' }))
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8])
    .toEqual({ option_lots: 1, take_profit_points: 42.5, ema_length: 50 }))
})

it('automatically replays 200-point ITM options in the five-second tester', async () => {
  const account = { id: 7, broker: 'paper' } as Account
  const strategy = {
    key: 'nifty-ema200-tp28', default_timeframe: '5s', timeframes: ['5s'],
    backtest_spot_five_second: true, backtest_weekly_options: true,
    backtest_option_symbol: 'NSE:NIFTY50-INDEX',
  } as CatalogStrategy
  vi.mocked(loadOptionExpiries).mockResolvedValue(['2026-12-29'])
  render(<MemoryRouter initialEntries={['/?start=2026-12-22&end=2026-12-29']}><StrategyTester s={strategy} account={account} /></MemoryRouter>)

  fireEvent.click(screen.getByRole('button', { name: 'Options' }))
  expect(screen.getByLabelText('Instrument')).toHaveTextContent('NSE:NIFTY50-INDEX')
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8]).toEqual({ option_lots: 1 }))
  const expiry = await screen.findByRole('combobox', { name: 'Option expiry' })
  await screen.findByRole('option', { name: /29 Dec/ })
  fireEvent.change(expiry, { target: { value: '2026-12-29' } })
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8])
    .toEqual({ option_expiry: '2026-12-29', option_lots: 1 }))
})

it('defaults the 5 EMA options tester to weekly rollover and allows a fixed expiry', async () => {
  const account = { id: 7, broker: 'paper' } as Account
  const strategy = {
    key: '5-ema', default_timeframe: '1m', timeframes: ['1m'],
    backtest_weekly_options: true, backtest_option_symbol: 'NSE:NIFTY50-INDEX',
  } as CatalogStrategy
  vi.mocked(loadOptionExpiries).mockResolvedValue(['2026-12-15', '2026-12-22'])
  render(
    <MemoryRouter initialEntries={['/?market=options&symbol=NFO%3ANIFTY25100CE&lots=2&start=2026-12-14&end=2026-12-14']}>
      <StrategyTester s={strategy} account={account} />
    </MemoryRouter>,
  )

  const expiry = await screen.findByRole('combobox', { name: 'Option expiry' })
  expect(expiry).toHaveValue('')
  expect(screen.getByRole('option', { name: /Upcoming expiry each week/ })).toBeInTheDocument()
  expect(screen.getByLabelText('Instrument')).toHaveTextContent('NSE:NIFTY50-INDEX')
  expect(loadOptionExpiries).toHaveBeenCalledWith(7, 'NSE:NIFTY50-INDEX', '2026-12-14')
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8]).toEqual({ option_lots: 2 }))
  await screen.findByRole('option', { name: /22 Dec/ })
  fireEvent.change(expiry, { target: { value: '2026-12-22' } })
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8])
    .toEqual({ option_expiry: '2026-12-22', option_lots: 2 }))
  fireEvent.change(expiry, { target: { value: '' } })
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[8]).toEqual({ option_lots: 2 }))
})

it.each([
  ['fyers', 'NSE:NIFTY50-INDEX'],
  ['zerodha', 'NSE:NIFTY 50'],
] as const)('uses the fixed spot index for %s even when the URL names an option', async (broker, symbol) => {
  const account = { id: 1, broker } as Account
  const strategy = {
    key: 'fixed-spot-test',
    default_timeframe: '1m',
    timeframes: ['1m'],
    backtest_symbol: 'NSE:NIFTY50-INDEX',
  } as CatalogStrategy
  render(
    <MemoryRouter initialEntries={['/strategies/test?symbol=NSE%3ANIFTY26D1525500CE']}>
      <StrategyTester s={strategy} account={account} />
    </MemoryRouter>,
  )

  expect(screen.queryByRole('combobox', { name: 'Instrument' })).not.toBeInTheDocument()
  expect(screen.getByLabelText('Instrument')).toHaveTextContent(symbol)
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[2]).toBe(symbol))
})

it('selects the broker option symbol from the tester search results', async () => {
  const account = { id: 1, broker: 'fyers' } as Account
  const strategy = { key: 'test', timeframes: ['1m'] } as CatalogStrategy
  const symbol = 'NSE:NIFTY26DEC26000CE'
  vi.mocked(searchInstruments).mockResolvedValue([
    { symbol, ticker: 'NIFTY', name: 'NIFTY 29 Dec 2026 26000 CE', kind: 'option' },
  ])
  render(<MemoryRouter><StrategyTester s={strategy} account={account} /></MemoryRouter>)

  const input = screen.getByRole('combobox', { name: 'Instrument' })
  fireEvent.change(input, { target: { value: 'nifty 26000 ce' } })
  await screen.findByRole('option', { name: /26000 CE/ })
  expect(searchInstruments).toHaveBeenCalledWith(account.id, 'nifty 26000 ce', expect.any(AbortSignal), {
    includeOptions: true, includeFutures: true,
  })
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'true')
  fireEvent.keyDown(input, { key: 'Enter' })

  expect(screen.getByRole('combobox', { name: 'Instrument' })).toHaveValue(symbol)
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[2]).toBe(symbol))
})

it('shows both sides of strategy performance', async () => {
  const account = { id: 1, broker: 'fyers' } as Account
  const strategy = {
    key: 'two-way-performance-test', default_timeframe: '1m', timeframes: ['1m'],
  } as CatalogStrategy
  const emptyStats = { trades: 0, wins: 0, profit_factor: null } as TesterStats
  const report: Performance = {
    deployment_key: strategy.key, symbol: 'NSE:NIFTY50-INDEX', timeframe: '1m',
    candles: 10, capital: 500000, size_pct: 100, fixed_quantity: 1,
    blocked_signals: 0, commission_per_unit: 0, generated_at: '2026-12-01T10:00:00Z',
    start: '2026-12-01', end: '2026-12-01', data_from: '2026-12-01', data_to: '2026-12-01',
    assumptions: [], trades: [], buy_hold: [], summary: { all: emptyStats, long: emptyStats, short: emptyStats },
  }
  vi.mocked(loadPerformance).mockResolvedValueOnce(report)

  render(<MemoryRouter initialEntries={['/?view=summary']}><StrategyTester s={strategy} account={account} /></MemoryRouter>)

  expect(await screen.findByRole('columnheader', { name: 'Long' })).toBeInTheDocument()
  expect(screen.getByRole('columnheader', { name: 'Short' })).toBeInTheDocument()
})

it.each([
  ['NSE:NIFTY26DEC26000PE', 'NIFTY 29 Dec 2026 26000 PE', 'option'],
  ['NSE:NIFTY26DECFUT', 'NIFTY Futures 29 Dec 2026', 'future'],
] as const)('backtests the selected NIFTY contract %s directly', async (contract, name, kind) => {
  const account = { id: 1, broker: 'fyers' } as Account
  const strategy = {
    key: 'selected-contract-test',
    default_timeframe: '1m',
    timeframes: ['1m'],
  } as CatalogStrategy
  const spot = 'NSE:NIFTY50-INDEX'
  vi.mocked(searchInstruments).mockResolvedValue([
    { symbol: spot, ticker: 'NIFTY', name: 'NIFTY 50', kind: 'index' },
    { symbol: contract, ticker: 'NIFTY', name, kind },
  ])
  render(<MemoryRouter><StrategyTester s={strategy} account={account} /></MemoryRouter>)

  const input = screen.getByRole('combobox', { name: 'Instrument' })
  expect(input).toHaveValue(spot)
  fireEvent.focus(input)
  fireEvent.click(await screen.findByRole('option', { name: new RegExp(name) }))
  expect(screen.getByRole('combobox', { name: 'Instrument' })).toHaveValue(contract)
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[2]).toBe(contract))
  expect(vi.mocked(loadPerformance).mock.lastCall?.[8]).toBeUndefined()
})
