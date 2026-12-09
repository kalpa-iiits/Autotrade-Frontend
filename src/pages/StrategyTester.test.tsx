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
  expect(searchInstruments).toHaveBeenCalledWith(account.id, 'nifty 26000 ce', expect.any(AbortSignal), true)
  fireEvent.keyDown(input, { key: 'ArrowDown' })
  expect(screen.getByRole('option')).toHaveAttribute('aria-selected', 'true')
  fireEvent.keyDown(input, { key: 'Enter' })

  expect(screen.getByRole('combobox', { name: 'Instrument' })).toHaveValue(symbol)
  await waitFor(() => expect(vi.mocked(loadPerformance).mock.lastCall?.[2]).toBe(symbol))
})
