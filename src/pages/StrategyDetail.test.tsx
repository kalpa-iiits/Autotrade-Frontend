import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { Account, CatalogStrategy } from '../api/types'
import { InstrumentInput } from '../components/InstrumentInput'
import { searchInstruments } from '../strategies'
import {
  BacktestOnlyPanel,
  PaperOnlyPanel,
  deploymentPanelMode,
} from './StrategyDetail'

const paper = { broker: 'paper' } as Account
const live = { broker: 'zerodha', label: 'Main Zerodha' } as Account

vi.mock(import('../strategies'), async (importOriginal) => ({
  ...await importOriginal(),
  searchInstruments: vi.fn(),
}))

describe('strategy deployment access', () => {
  it('keeps backtests non-deployable and restricts paper-only strategies', () => {
    expect(deploymentPanelMode({ backtest_only: true, paper_only: false }, paper)).toBe('backtest-only')
    expect(deploymentPanelMode({ backtest_only: false, paper_only: true }, live)).toBe('paper-only')
    expect(deploymentPanelMode({ backtest_only: false, paper_only: true }, null)).toBe('paper-only')
    expect(deploymentPanelMode({ backtest_only: false, paper_only: true }, paper)).toBe('deploy')
    expect(deploymentPanelMode({ backtest_only: false, paper_only: false }, live)).toBe('deploy')
  })

  it('directs live-account users to select a paper account', () => {
    render(<MemoryRouter><PaperOnlyPanel account={live} /></MemoryRouter>)

    expect(screen.getByRole('heading', { name: 'Paper account required' })).toBeInTheDocument()
    expect(screen.getByText(/Main Zerodha is a live Zerodha account/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open broker accounts' })).toHaveAttribute('href', '/accounts')
  })

  it('links the audited replay to the paper-forward strategy', () => {
    const strategy = {
      key: 'nifty-max5-historical-fit-2015-2026',
    } as CatalogStrategy
    render(<MemoryRouter><BacktestOnlyPanel s={strategy} /></MemoryRouter>)

    expect(screen.getByRole('link', { name: 'Open forward-trading version' })).toHaveAttribute(
      'href',
      '/strategies/nifty-max5-forward-paper',
    )
  })

  it('lets the signal instrument field pick a listed NIFTY option with its exact expiry', async () => {
    const symbol = 'NFO:NIFTY26DEC26000PE'
    vi.mocked(searchInstruments).mockResolvedValue([
      { symbol, ticker: 'NIFTY', name: 'NIFTY 29 Dec 2026 26000 PE', kind: 'option' },
    ])

    function SignalInstrument() {
      const [value, setValue] = useState('NSE:NIFTY50-INDEX')
      return <label>Signal instrument
        <InstrumentInput accountId={1} value={value} onChange={setValue} listId="signals" includeNiftyOptions />
      </label>
    }

    render(<SignalInstrument />)
    const input = screen.getByRole('combobox', { name: 'Signal instrument' })
    fireEvent.focus(input)
    const option = await screen.findByRole('option', { name: /29 Dec 2026 26000 PE/ })
    expect(searchInstruments).toHaveBeenCalledWith(1, 'NIFTY', expect.any(AbortSignal), { includeOptions: true })
    fireEvent.click(option)
    expect(input).toHaveValue(symbol)
  })

  it('lets the unrestricted signal instrument field pick single-stock options', async () => {
    const symbol = 'NSE:RELIANCE26DEC1400CE'
    vi.mocked(searchInstruments).mockResolvedValue([
      { symbol, ticker: 'RELIANCE', name: 'RELIANCE 29 Dec 2026 1400 CE', kind: 'option' },
    ])
    const onChange = vi.fn()
    render(<InstrumentInput accountId={1} value="RELIANCE 1400 CE" onChange={onChange} listId="stock-options" includeOptions />)

    fireEvent.focus(screen.getByRole('combobox'))
    fireEvent.click(await screen.findByRole('option', { name: /RELIANCE 29 Dec 2026 1400 CE/ }))
    expect(onChange).toHaveBeenCalledWith(symbol)
  })
})
