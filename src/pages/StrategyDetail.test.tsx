import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { Account, CatalogStrategy } from '../api/types'
import { api } from '../api/client'
import { InstrumentInput } from '../components/InstrumentInput'
import { searchInstruments } from '../strategies'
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
      expect(await screen.findByText('09:22 NIFTY 50 spot · Buy only')).toBeInTheDocument()
      expect(screen.getByText('+5,067.70 pts')).toBeInTheDocument()
      expect(screen.getByText('290.70 pts')).toBeInTheDocument()
      expect(screen.getByRole('img', { name: 'Performance chart for 1517 trades' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Open NIFTY Strategy Tester' })).toHaveAttribute(
        'href',
        '/strategies/nifty-0922-range-breakout-options?start=2026-01-01&end=2026-12-11&tf=1m#performance',
      )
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

  it('arms the market-open breakout on the selected option candle timeframe', async () => {
    selectedBroker.name = 'arrow'
    const key = 'previous-body-breakout'
    const catalog: CatalogStrategy = {
      key, strategy: key, label: 'Previous Body Breakout', description: 'Trade a selected instrument.',
      tags: [], rules: [], params: [],
      default_timeframe: '1m', default_symbol: null,
      timeframes: ['1m', '3m', '5m', '10m', '15m', '30m', '60m'],
      quantity: 1, max_order_qty: 3600, max_position: 1800, max_orders_per_day: 100,
      backtest_initial_capital: null, backtest_note: 'Buy-only replay of the selected instrument.', backtest_only: false,
      paper_only: false, capital_sizing: false, backtest_fixed_quantity: null,
      backtest_commission_per_unit: 0,
      opening_option_details: {
        description: 'Select the contracts from the 09:15 NIFTY open.',
        tags: ['NIFTY Options'], rules: [], params: [], default_lot_size: 65,
      },
    }
    const get = vi.spyOn(api, 'GET').mockResolvedValue({ data: catalog, response: new Response() })
    const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: {}, response: new Response() })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)

    try {
      render(<MemoryRouter initialEntries={['/strategies/previous-body-breakout']}>
        <Routes><Route path="/strategies/:key" element={<StrategyDetail />} /></Routes>
      </MemoryRouter>)

      const timeframes = await screen.findByRole('group', { name: 'Option candle timeframe' })
      fireEvent.click(within(timeframes).getByRole('button', { name: '30m' }))
      for (const side of ['CE', 'PE']) {
        const input = screen.getByRole('spinbutton', { name: `${side} units per trade` })
        expect(input).toHaveAttribute('placeholder', 'e.g. 65')
        fireEvent.change(input, { target: { value: '65' } })
        expect(input).toHaveValue(65)
      }
      expect(screen.getAllByText('65 units = 1 lot')).toHaveLength(2)
      fireEvent.click(screen.getByRole('button', { name: 'Arm Auto CE + PE' }))

      expect(await screen.findByText(/armed for the 09:15 IST selection/)).toBeInTheDocument()
      expect(post).toHaveBeenCalledWith('/api/strategies/opening-option-pair', {
        body: { account_id: 1, deployment_key: key, timeframe: '30m', ce_quantity: 65, pe_quantity: 65 },
      })
      expect(screen.getByRole('heading', { name: 'Backtest data' })).toBeInTheDocument()
      expect(screen.getByText('Buy-only replay of the selected instrument.')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Choose a single option' })).toHaveAttribute(
        'href', '/strategies/previous-body-breakout-single-option',
      )
      expect(screen.getByRole('link', { name: 'Two-way stop reversal' })).toHaveAttribute(
        'href', '/strategies/previous-body-breakout?mode=manual',
      )
    } finally {
      get.mockRestore()
      post.mockRestore()
      confirm.mockRestore()
    }
  })

  it('keeps backtests non-deployable and restricts paper-only strategies', () => {
    expect(deploymentPanelMode({ backtest_only: true, paper_only: false }, paper)).toBe('backtest-only')
    expect(deploymentPanelMode({ backtest_only: false, paper_only: true }, live)).toBe('paper-only')
    expect(deploymentPanelMode({ backtest_only: false, paper_only: true }, null)).toBe('paper-only')
    expect(deploymentPanelMode({ backtest_only: false, paper_only: true }, paper)).toBe('deploy')
    expect(deploymentPanelMode({ backtest_only: false, paper_only: false }, live)).toBe('deploy')
  })

  it('adds 65 units as one lot of the selected Arrow put', async () => {
    selectedBroker.name = 'arrow'
    const key = 'previous-body-breakout-single-option'
    const symbol = 'NFO:NIFTY29DEC26P25000'
    const catalog: CatalogStrategy = {
      key, strategy: key, label: 'Previous Body Breakout · Single Option', description: 'Buy one option.',
      tags: [], rules: [], params: [], default_timeframe: '1m', timeframes: ['1m'], default_symbol: null,
      quantity: 1, max_order_qty: 3600, max_position: 1800, max_orders_per_day: 100, capital_sizing: false,
      backtest_initial_capital: null, backtest_note: null, backtest_only: false, paper_only: false,
      backtest_fixed_quantity: 1, backtest_commission_per_unit: 0,
    }
    const get = vi.spyOn(api, 'GET').mockResolvedValue({ data: catalog, response: new Response() })
    const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: { symbol, timeframe: '1m' }, response: new Response() })
    vi.mocked(searchInstruments).mockResolvedValue([
      { symbol, ticker: 'NIFTY', name: 'NIFTY 29 Dec 2026 25000 PE', kind: 'option', lot_size: 65 },
    ])

    try {
      render(<MemoryRouter initialEntries={[`/strategies/${key}`]}>
        <Routes><Route path="/strategies/:key" element={<StrategyDetail />} /></Routes>
      </MemoryRouter>)
      const input = await screen.findByRole('combobox', { name: 'Option contract' })
      const add = screen.getByRole('button', { name: 'Add strategy' })
      const quantity = screen.getByRole('textbox', { name: 'Units per trade' })
      expect(screen.getByText('Units per trade')).toBeVisible()
      expect(quantity).toHaveAttribute('placeholder', 'Enter units')
      fireEvent.change(input, { target: { value: 'NSE:NIFTY50-INDEX' } })
      expect(add).toBeDisabled()
      fireEvent.change(input, { target: { value: symbol } })
      expect(await screen.findByText('1 lot = 65 units. Enter a multiple of 65.')).toBeInTheDocument()
      expect(quantity).toHaveAttribute('placeholder', 'e.g. 65')
      fireEvent.change(quantity, { target: { value: '1' } })
      expect(add).toBeDisabled()
      fireEvent.change(quantity, { target: { value: '65' } })
      expect(screen.getByText('65 units = 1 lot.')).toBeInTheDocument()
      fireEvent.click(add)
      expect(await screen.findByText(/Added on NIFTY29DEC26P25000/)).toBeInTheDocument()
      expect(post).toHaveBeenCalledWith('/api/strategies', { body: {
        account_id: 1, deployment_key: key, symbol, timeframe: '1m', size_mode: 'fixed', fixed_quantity: 65,
      } })
    } finally {
      get.mockRestore()
      post.mockRestore()
    }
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
