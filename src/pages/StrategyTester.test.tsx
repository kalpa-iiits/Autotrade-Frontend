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
