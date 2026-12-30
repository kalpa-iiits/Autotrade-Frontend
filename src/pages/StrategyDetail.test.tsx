import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { Account, CatalogStrategy, Performance, TesterStats } from '../api/types'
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
  it('adds the NIFTY launcher using its fixed index and shows no tester', async () => {
    selectedBroker.name = 'arrow'
    const key = 'nifty-reference-breakout-launcher'
    const symbol = 'NSE:NIFTY50-INDEX'
    const catalog: CatalogStrategy = {
      key, strategy: 'nifty_reference_breakout_launcher', label: 'NIFTY Reference Breakout Launcher', description: 'Launch option strategies.',
      tags: [], rules: [], params: [], default_symbol: symbol, default_timeframe: '1m', timeframes: ['1m'],
      required_execution_brokers: ['arrow', 'fyers'], backtest_unavailable: 'Test individual contracts.',
      quantity: 1, max_order_qty: 1800, max_position: 1800, max_orders_per_day: 20,
      paper_only: false, backtest_only: false, capital_sizing: false, backtest_commission_per_unit: 0,
      backtest_fixed_quantity: null, backtest_initial_capital: null, backtest_note: null,
    }
    const get = vi.spyOn(api, 'GET').mockResolvedValue({ data: catalog, response: new Response() })
    const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: { symbol, timeframe: '1m' }, response: new Response() })
    try {
      render(<MemoryRouter initialEntries={[`/strategies/${key}`]}>
        <Routes><Route path="/strategies/:key" element={<StrategyDetail />} /></Routes>
      </MemoryRouter>)

      fireEvent.click(await screen.findByRole('button', { name: 'Add launcher' }))
      expect(await screen.findByText('Launcher added. Start it from My Strategies to watch NIFTY 50.')).toBeInTheDocument()
      expect(post).toHaveBeenCalledWith('/api/strategies', {
        body: { deployment_key: key, account_id: 1, symbol, timeframe: '1m' },
      })
      expect(screen.queryByRole('heading', { name: 'Backtest data' })).not.toBeInTheDocument()
    } finally {
      get.mockRestore()
      post.mockRestore()
    }
  })

  it.each(['fyers', 'arrow'])('shows the auto pair’s buy-only breakout and stop rules on %s', async (broker) => {
    selectedBroker.name = broker
    const key = 'nifty-open-reference-futures-1pt-tp50'
    const catalog = {
      key, label: 'Opening Reference · Long Only', description: 'Buy one manual contract.',
      default_timeframe: '1m', timeframes: ['1m'], default_symbol: 'NSE:NIFTY50-INDEX',
      max_order_qty: 1_800, max_position: 1_800,
      opening_option_details: {
        description: 'Buy each option on its own opening body high breakout.', tags: ['NIFTY Options', 'Long only'],
        tester: {
          key: 'nifty-0922-crossover-arm-replay',
          default_timeframe: '1m', timeframes: ['1m'],
          backtest_symbol: 'NSE:NIFTY50-INDEX', backtest_option_pair: true,
          backtest_weekly_options: true, backtest_fixed_quantity: 65,
        },
        rules: [
          { kind: 'entry_long', title: 'opening body high breakout', conditions: [
            'Buy on a trade tick strictly above the body high.',
            'Price the order using this option’s own fresh streaming quote.',
          ] },
          { kind: 'exit', title: 'Stop, target and square-off', conditions: [
            'The initial stop is 5 premium points below the body high.',
            'Take profit at +80 premium points from the actual entry fill.',
          ] },
        ],
        params: [{ name: 'stop_offset', title: 'Initial stop below body high (points)', value: 5, default: 5, description: null }],
      },
    } as CatalogStrategy
    const get = vi.spyOn(api, 'GET').mockResolvedValue({ data: catalog, response: new Response() })
    try {
      render(<MemoryRouter initialEntries={[`/strategies/${key}`]}>
        <Routes><Route path="/strategies/:key" element={<StrategyDetail />} /></Routes>
      </MemoryRouter>)

      expect(await screen.findByText('Buy each option on its own opening body high breakout.')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Arm Auto CE + PE' })).toBeInTheDocument()
      expect(screen.getByRole('heading', { name: 'Backtest data' })).toBeInTheDocument()
      const spot = screen.getByRole('button', { name: 'Spot' })
      expect(spot).toHaveAttribute('aria-pressed', 'true')
      await waitFor(() => expect(loadPerformance).toHaveBeenCalledWith(
        'nifty-0922-crossover-arm-replay', 1, 'NSE:NIFTY50-INDEX', '1m',
        expect.anything(), expect.any(Number), expect.any(Number), 65, undefined,
      ))
      fireEvent.click(screen.getByRole('button', { name: 'Options' }))
      await waitFor(() => expect(loadPerformance).toHaveBeenCalledWith(
        'nifty-0922-crossover-arm-replay', 1, 'NSE:NIFTY50-INDEX', '1m',
        expect.anything(), expect.any(Number), expect.any(Number), 65,
        { option_lots: 1 },
      ))
      expect(screen.queryByRole('combobox', { name: 'Option expiry' })).not.toBeInTheDocument()
      expect(screen.getByText('Trigger conditions')).toBeInTheDocument()
      expect(screen.getByText('opening body high breakout')).toBeInTheDocument()
      expect(screen.getByText(`Price the order using this option’s own fresh ${broker === 'arrow' ? 'Arrow' : 'FYERS'} quote.`)).toBeInTheDocument()
      expect(screen.getByText('Initial stop below body high (points)')).toBeInTheDocument()
      expect(screen.queryByText(/raise the stop to entry \+50/)).not.toBeInTheDocument()
      expect(screen.getByText(/Take profit at \+80/)).toBeInTheDocument()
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

  it.each(['paper', 'zerodha', 'fyers', 'arrow'])('shows the same CE + PE rules and tester on %s', async (broker) => {
    selectedBroker.name = broker
    const key = 'nifty-red-candle-short'
    const testerSymbol = broker === 'zerodha' ? 'NSE:NIFTY 50' : 'NSE:NIFTY50-INDEX'
    const catalog: CatalogStrategy = {
      key, label: 'NIFTY 09:25 Green-Candle Arm', strategy: 'nifty_red_candle_short',
      description: 'Buy NIFTY after a green candle.',
      tags: [], rules: [{ kind: 'exit', title: 'Trade exits', conditions: ['The spot paper target is 40 points.'] }],
      params: [], paper_only: true, backtest_only: false, default_timeframe: '1m',
      timeframes: ['1m'], default_symbol: 'NSE:NIFTY50-INDEX', backtest_symbol: 'NSE:NIFTY50-INDEX',
      quantity: 1, max_order_qty: 1, max_position: 1, max_orders_per_day: 1_000, capital_sizing: false,
      backtest_fixed_quantity: 65, execution_quantity_locked: true, backtest_fixed_size_only: true,
      backtest_weekly_options: true, backtest_spot_five_second: true,
      backtest_option_note: 'Replay the live red-candle premium trailing rules.',
      backtest_initial_capital: null,
      backtest_note: 'Buy NIFTY spot after a red one-minute candle of at least 4 index points.',
      backtest_commission_per_unit: 0,
      green_option_arm: {
        key: 'nifty-green-candle-option-arm', brokers: ['fyers', 'arrow'], max_units: 1800,
        description: 'Buy a NIFTY call or put after a red premium candle.',
        rules: [{ kind: 'exit', title: 'Premium exits', conditions: ['Start with an 8-point stop and trail after +40.'] }],
      },
    }
    const get = vi.spyOn(api, 'GET').mockResolvedValue({ data: catalog, response: new Response() })
    const stats = { trades: 0, wins: 0, win_rate: null, net_pnl: 123.45, net_pnl_pct: 0.02,
      profit_factor: null, max_drawdown: 0, max_drawdown_pct: 0 } as TesterStats
    const report: Performance = {
      deployment_key: key, symbol: testerSymbol, timeframe: '1m',
      capital: 500000, size_pct: 100, fixed_quantity: 65, commission_per_unit: 0, pnl_basis: 'gross',
      start: '2026-12-01', end: '2026-12-24', data_from: '2026-12-01T09:15:00+05:30',
      data_to: '2026-12-24T15:29:00+05:30', candles: 6750, blocked_signals: 0,
      assumptions: [], generated_at: '2026-12-24T15:30:00+05:30',
      summary: { all: stats, long: stats, short: stats }, trades: [], buy_hold: [],
    }
    vi.mocked(loadPerformance).mockReset().mockImplementation(async (...args) => {
      const options = args[8]
      if (!options) return report
      return {
        ...report, ...options, trades: [{
          number: 1, direction: 'LONG', quantity: 65,
          entry_at: '2026-12-24T15:18:00+05:30', entry_price: 161.45, entry_reason: 'Red premium candle',
          exit_at: '2026-12-24T15:30:00+05:30', exit_price: 165.70, exit_reason: 'Session close',
          notional: 10494.25, pnl: 276.25, return_pct: 2.63, run_up: 312, drawdown: 198.25,
          commission: 0, cum_pnl: 276.25,
          option: {
            symbol: 'NFO:NIFTY2710525450PE', kind: 'PE', strike: 25450, expiry: '2026-12-22',
            lot: 65, spot_entry_price: 25263.50, atm_strike: 25250,
          },
        }],
      }
    })
    vi.mocked(searchInstruments).mockResolvedValue([])
    try {
      render(<MemoryRouter initialEntries={[`/strategies/${key}`]}>
        <Routes><Route path="/strategies/:key" element={<StrategyDetail />} /></Routes>
      </MemoryRouter>)

      expect(await screen.findByRole('img', { name: 'Performance chart for 0 trades' })).toBeInTheDocument()
      expect(screen.getByText('Buy a NIFTY call or put after a red premium candle.')).toBeInTheDocument()
      expect(screen.getByText('Start with an 8-point stop and trail after +40.')).toBeInTheDocument()
      expect(screen.queryByText('The spot paper target is 40 points.')).not.toBeInTheDocument()
      if (broker === 'paper' || broker === 'zerodha') {
        expect(screen.getByRole('heading', { name: 'Options broker required' })).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Arm Auto CE + PE' })).not.toBeInTheDocument()
      } else {
        expect(screen.getByRole('button', { name: 'Arm Auto CE + PE' })).toBeInTheDocument()
      }
      expect(screen.getByText('+123.45')).toBeInTheDocument()
      expect(screen.getByText('Gross P&L')).toBeInTheDocument()
      expect(screen.getByText(/red one-minute candle of at least 4 index points/)).toBeInTheDocument()
      expect(screen.getByText(/simulated fills from observed five-second NIFTY 50 index prices/)).toBeInTheDocument()
      expect(screen.getByLabelText('Instrument')).toHaveTextContent(testerSymbol)
      expect(screen.getByRole('button', { name: 'Spot' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.queryByRole('button', { name: 'Saved 2026 replay' })).not.toBeInTheDocument()
      expect(loadPerformance).toHaveBeenCalledWith(
        key, 1, testerSymbol, '1m', expect.anything(), 500000, 100, 65, undefined,
      )
      fireEvent.click(screen.getByTitle('Initial capital and order size'))
      const units = screen.getByRole('textbox', { name: 'Units per trade' })
      expect(units).toHaveValue('65')
      fireEvent.change(units, { target: { value: '2' } })
      fireEvent.change(screen.getByRole('textbox', { name: 'Initial capital' }), { target: { value: '1000000' } })
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
      fireEvent.click(screen.getByTitle('Date range'))
      expect(screen.getByRole('button', { name: /Last 12 months/ })).toBeInTheDocument()
      fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } })
      fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-24' } })
      fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
      await waitFor(() => expect(loadPerformance).toHaveBeenCalledWith(
        key, 1, testerSymbol, '1m',
        { start: '2026-12-01', end: '2026-12-24' }, 1_000_000, 100, 2, undefined,
      ))

      fireEvent.click(screen.getByRole('button', { name: 'Options' }))
      expect(screen.getByRole('button', { name: 'Options' })).toHaveAttribute('aria-pressed', 'true')
      expect(screen.getByText(/Replay the live red-candle premium trailing rules/)).toBeInTheDocument()
      expect(screen.queryByRole('combobox', { name: 'Option expiry' })).not.toBeInTheDocument()
      await waitFor(() => expect(loadPerformance).toHaveBeenCalledWith(
        key, 1, testerSymbol, '1m',
        { start: '2026-12-01', end: '2026-12-24' }, 1_000_000, 100, 2,
        { option_lots: 1 },
      ))
      fireEvent.click(screen.getByRole('button', { name: 'List of trades' }))
      expect(await screen.findByText('25,450 PE · ATM +200')).toBeInTheDocument()
      expect(screen.getByText('ATM 25,250 · Spot 25,263.50')).toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: 'Premium' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Arm paper strategy' })).not.toBeInTheDocument()
      if (broker === 'paper') {
        fireEvent.click(screen.getByRole('link', { name: 'Open the NIFTY spot paper strategy' }))
        expect(await screen.findByText('The spot paper target is 40 points.')).toBeInTheDocument()
        const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: { id: 42, status: 'running' }, response: new Response() })
        try {
          fireEvent.click(screen.getByRole('button', { name: 'Arm paper strategy' }))
          expect(await screen.findByText(/armed for paper trading/)).toBeInTheDocument()
          expect(post).toHaveBeenNthCalledWith(1, '/api/strategies', { body: {
            account_id: 1, deployment_key: key, symbol: 'NSE:NIFTY50-INDEX', timeframe: '1m',
          } })
          expect(post).toHaveBeenNthCalledWith(2, '/api/strategies/{instance_id}/start', { params: { path: { instance_id: 42 } } })
        } finally {
          post.mockRestore()
        }
      }
    } finally {
      vi.mocked(loadPerformance).mockReset()
      get.mockRestore()
    }
  })

  it('directs live-account users to select a paper account', () => {
    render(<MemoryRouter><PaperOnlyPanel account={live} /></MemoryRouter>)

    expect(screen.getByRole('heading', { name: 'Paper account required' })).toBeInTheDocument()
    expect(screen.getByText(/Main Zerodha is a live Zerodha account/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open broker accounts' })).toHaveAttribute('href', '/accounts')
  })

  it.each(['fyers', 'arrow'])('offers the live CE + PE arm on %s with independent units', async (broker) => {
    selectedBroker.name = broker
    const key = 'nifty-red-candle-short'
    const armKey = 'nifty-green-candle-option-arm'
    const catalog: CatalogStrategy = {
      key, label: 'NIFTY 09:25 Green-Candle Arm', strategy: 'nifty_red_candle_short',
      description: 'Buy NIFTY after a green candle.', tags: [], rules: [], params: [], paper_only: true,
      default_symbol: 'NSE:NIFTY50-INDEX', backtest_symbol: 'NSE:NIFTY50-INDEX', default_timeframe: '1m', timeframes: ['1m'],
      quantity: 1, max_order_qty: 1, max_position: 1, max_orders_per_day: 1000,
      backtest_initial_capital: null, backtest_note: null, backtest_only: false, capital_sizing: false,
      backtest_fixed_quantity: 65, backtest_commission_per_unit: 0.25,
      green_option_arm: { key: armKey, brokers: ['fyers', 'arrow'], max_units: 1800, rules: [] },
    }
    const get = vi.spyOn(api, 'GET').mockResolvedValue({ data: catalog, response: new Response() })
    const post = vi.spyOn(api, 'POST').mockResolvedValue({ data: { strategies: [] }, response: new Response() })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      render(<MemoryRouter initialEntries={[`/strategies/${key}`]}>
        <Routes><Route path="/strategies/:key" element={<StrategyDetail />} /></Routes>
      </MemoryRouter>)
      const arm = await screen.findByRole('button', { name: 'Arm Auto CE + PE' })
      expect(screen.queryByRole('heading', { name: 'Paper account required' })).not.toBeInTheDocument()
      fireEvent.change(screen.getByRole('spinbutton', { name: 'CE units per trade' }), { target: { value: '65' } })
      fireEvent.change(screen.getByRole('spinbutton', { name: 'PE units per trade' }), { target: { value: '130' } })
      fireEvent.click(arm)
      expect(await screen.findByText(/CE \+ PE is armed/)).toBeInTheDocument()
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('live option orders'))
      expect(post).toHaveBeenCalledWith('/api/strategies/opening-option-pair', { body: {
        account_id: 1, deployment_key: armKey, ce_quantity: 65, pe_quantity: 130,
      } })
    } finally {
      confirm.mockRestore()
      post.mockRestore()
      get.mockRestore()
    }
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
