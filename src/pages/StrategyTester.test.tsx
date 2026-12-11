import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import type { Account, CatalogStrategy } from '../api/types'
import { loadPerformance, searchInstruments } from '../strategies'
import StrategyTester from './StrategyTester'

vi.mock(import('../strategies'), async (importOriginal) => ({
  ...await importOriginal(),
  searchInstruments: vi.fn(),
  loadPerformance: vi.fn(),
}))

it.each([
  ['fyers', 'NSE:NIFTY50-INDEX'],
  ['zerodha', 'NSE:NIFTY 50'],
] as const)('uses the fixed spot index for %s even when the URL names an option', async (broker, symbol) => {
  const account = { id: 1, broker } as Account
  const strategy = {
    key: 'nifty-immediate-100-reversal-atm-options',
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

it.each([
  ['NSE:NIFTY26DEC26000PE', 'NIFTY 29 Dec 2026 26000 PE', 'option'],
  ['NSE:NIFTY26DECFUT', 'NIFTY Futures 29 Dec 2026', 'future'],
] as const)('backtests the selected NIFTY contract %s directly', async (contract, name, kind) => {
  const account = { id: 1, broker: 'fyers' } as Account
  const strategy = {
    key: 'nifty-previous-candle-reversal-atm-options',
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
