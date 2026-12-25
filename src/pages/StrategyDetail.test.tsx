import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { Account, CatalogStrategy } from '../api/types'
import { api } from '../api/client'
import { InstrumentInput } from '../components/InstrumentInput'
import { loadPerformance, searchInstruments } from '../strategies'
import StrategyDetail, {
  BacktestOnlyPanel,
  PaperOnlyPanel,
  deploymentPanelMode,
} from './StrategyDetail'

const selectedBroker = vi.hoisted(() => ({ name: 'fyers' }))

const paper = { broker: 'paper' } as Account
const live = { broker: 'zerodha', label: 'Main Zerodha' } as Account

vi.mock(import('../strategies'), async (importOriginal) => ({
  ...await importOriginal(),
  searchInstruments: vi.fn(),
  loadOptionExpiries: vi.fn().mockResolvedValue(['2026-12-29', '2027-01-05']),
  loadPerformance: vi.fn(),
}))

vi.mock(import('../accounts'), async (importOriginal) => ({
  ...await importOriginal(),
  useCurrentAccount: () => ({ id: 1, broker: selectedBroker.name, label: 'Test broker' }) as Account,
}))

vi.mock(import('../components/TesterChart'), () => ({
  TesterChart: ({ trades }) => <div role="img" aria-label={`Performance chart for ${trades.length} trades`} />,
}))

vi.mock('../summary', () => ({
  useSummary: () => ({ strategies: { data: { strategies: [] } }, reload: vi.fn() }),
}))

describe('strategy deployment access', () => {
  it.each(['fyers', 'arrow'])('shows the auto pair’s buy-only breakout and stop rules on %s', async (broker) => {
    selectedBroker.name = broker
    const key = 'nifty-open-reference-futures-1pt-tp50'
    const catalog = {
      key, label: 'Opening Reference · Long Only', description: 'Buy one manual contract.',
      default_timeframe: '1m', timeframes: ['1m'], default_symbol: 'NSE:NIFTY50-INDEX',
      max_order_qty: 1_800, max_position: 1_800,
      opening_option_details: {
        description: 'Buy each option on its own 09:22 high breakout.', tags: ['NIFTY Options', 'Long only'],
        tester: {
          key: 'nifty-0922-crossover-arm-replay',
          default_timeframe: '1m', timeframes: ['1m'],
          backtest_symbol: 'NSE:NIFTY50-INDEX', backtest_option_pair: true, backtest_fixed_quantity: 65,
        },
        rules: [
          { kind: 'entry_long', title: '09:22 high breakout', conditions: [
            'Buy on a trade tick strictly above the 09:22 high.',
            'Price the order using this option’s own fresh streaming quote.',
          ] },
          { kind: 'exit', title: 'Stop, target and square-off', conditions: [
            'The initial stop is 5 premium points below the 09:22 candle high.',
            'At +75 premium points from the actual entry fill, raise the stop to entry +50.',
            'At +140 premium points from the actual entry fill, raise the stop to entry +100.',
            'Take profit at +200 premium points from the actual entry fill.',
          ] },
        ],
        params: [{ name: 'stop_offset', title: 'Initial stop below 09:22 high (points)', value: 5, default: 5, description: null }],
      },
    } as CatalogStrategy
    const get = vi.spyOn(api, 'GET').mockResolvedValue({ data: catalog, response: new Response() })
    try {
      render(<MemoryRouter initialEntries={[`/strategies/${key}`]}>
        <Routes><Route path="/strategies/:key" element={<StrategyDetail />} /></Routes>
      </MemoryRouter>)

      expect(await screen.findByText('Buy each option on its own 09:22 high breakout.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Arm Auto CE + PE' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Backtest data' })).toBeInTheDocument()
      const spot = screen.getByRole('button', { name: 'Spot' })
      expect(spot).toHaveAttribute('aria-pressed', 'true')
      await waitFor(() => expect(loadPerformance).toHaveBeenCalledWith(
        'nifty-0922-crossover-arm-replay', 1, 'NSE:NIFTY50-INDEX', '1m',
        expect.anything(), expect.any(Number), expect.any(Number), 65, undefined,
      ))
      fireEvent.click(screen.getByRole('button', { name: 'Options' }))
      const expiry = await screen.findByRole('combobox', { name: 'Option expiry' })
      await screen.findByRole('option', { name: /5 Jan 2027/ })
      fireEvent.change(expiry, { target: { value: '2027-01-05' } })
      await waitFor(() => expect(loadPerformance).toHaveBeenCalledWith(
        'nifty-0922-crossover-arm-replay', 1, 'NSE:NIFTY50-INDEX', '1m',
        expect.anything(), expect.any(Number), expect.any(Number), 65,
        { option_expiry: '2027-01-05', option_lots: 1 },
      ))
      expect(screen.getByText('Trigger conditions')).toBeInTheDocument()
      expect(screen.getByText('09:22 high breakout')).toBeInTheDocument()
      expect(screen.getByText(`Price the order using this option’s own fresh ${broker === 'arrow' ? 'Arrow' : 'FYERS'} quote.`)).toBeInTheDocument()
      expect(screen.getByText('Initial stop below 09:22 high (points)')).toBeInTheDocument()
      expect(screen.getByText(/raise the stop to entry \+50/)).toBeInTheDocument()
      expect(screen.getByText(/raise the stop to entry \+100/)).toBeInTheDocument()
      expect(screen.getByText(/Take profit at \+200/)).toBeInTheDocument()
      expect(screen.queryByText('Buy one manual contract.')).not.toBeInTheDocument()
    } finally {
      get.mockRestore()
    }
  })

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

  it('lets the instrument picker select a listed NIFTY option with its exact expiry', async () => {
    const symbol = 'NFO:NIFTY26DEC26000PE'
    vi.mocked(searchInstruments).mockResolvedValue([
      { symbol, ticker: 'NIFTY', name: 'NIFTY 29 Dec 2026 26000 PE', kind: 'option' },
    ])

    function SignalInstrument() {
      const [value, setValue] = useState('NSE:NIFTY50-INDEX')
      return <label>Signal instrument
        <InstrumentInput accountId={1} value={value} onChange={setValue} listId="signals" includeOptions />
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

  it('lets the instrument picker select single-stock options', async () => {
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

  it('lets the opening-reference picker choose either a future or an option', async () => {
    const future = 'NFO:BANKNIFTY26DECFUT'
    const option = 'NFO:BANKNIFTY26DEC49000PE'
    vi.mocked(searchInstruments).mockResolvedValue([
      { symbol: 'NSE:NIFTYBANK-INDEX', ticker: 'BANKNIFTY', name: 'NIFTY Bank Index', kind: 'index' },
      { symbol: future, ticker: 'BANKNIFTY', name: 'BANKNIFTY December Futures', kind: 'future' },
      { symbol: option, ticker: 'BANKNIFTY', name: 'BANKNIFTY December 49000 PE', kind: 'option' },
    ])
    const onChange = vi.fn()
    render(<InstrumentInput accountId={1} value="BANKNIFTY" onChange={onChange} listId="open-reference"
      includeFutures includeOptions derivativesOnly />)

    const input = screen.getByRole('combobox')
    fireEvent.focus(input)
    expect(await screen.findByRole('option', { name: /December Futures/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Bank Index/ })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('option', { name: /49000 PE/ }))
    expect(onChange).toHaveBeenCalledWith(option)
    expect(searchInstruments).toHaveBeenCalledWith(1, 'BANKNIFTY', expect.any(AbortSignal), {
      includeOptions: true, includeFutures: true,
    })
  })
})
