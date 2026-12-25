import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import { loadPerformance } from '../strategies'
import Strategies from './Strategies'

const keys = vi.hoisted(() => ({
  tp100: 'nifty-open-reference-futures-1pt',
  tp50: 'nifty-open-reference-futures-1pt-tp50',
  replay: 'nifty-0922-crossover-arm-replay',
  standalone: 'nifty-adaptive-premium-reset-13l',
}))

vi.mock('../accounts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../accounts')>(),
  useCurrentAccount: () => ({ id: 1, broker: 'fyers', label: 'Test account' }),
}))

vi.mock('../summary', () => ({
  useSummary: () => ({
    strategies: { data: { strategies: [
      { deployment_key: 'auto-ce', status: 'running', opening_option: { deployment_key: keys.tp100, retired: true } },
      { deployment_key: 'auto-pe', status: 'running', opening_option: { retired: true } },
      { deployment_key: 'auto-ce-tp50', status: 'running', opening_option: { deployment_key: keys.tp50 } },
      { deployment_key: 'auto-pe-tp50', status: 'stopped', opening_option: { deployment_key: keys.tp50, armed: true } },
      { deployment_key: keys.standalone, status: 'running' },
    ] } },
  }),
}))

vi.mock('../strategies', async (importOriginal) => ({
  ...await importOriginal<typeof import('../strategies')>(),
  loadCatalog: async () => ({
    strategies: [
      {
        key: keys.tp50, label: 'Opening Reference TP 50', tags: [], default_timeframe: '1m',
        opening_option_details: {
          description: 'Buy each option on a 09:22 high breakout. After a stop, wait for a trade strictly inside the range. Lock 50 at +75 and take profit at +80 premium points.',
          tester: {
            key: keys.replay, backtest_symbol: 'NSE:NIFTY50-INDEX', default_timeframe: '1m', backtest_fixed_quantity: 65,
          },
        },
      },
      { key: keys.standalone, label: '13 L strategy', tags: [], default_timeframe: '5m' },
    ],
    pagination: { page: 1, total_pages: 1, total: 2 },
  }),
  loadPerformance: vi.fn(async (key: string) => key === keys.replay ? {
    summary: { all: { net_pnl: 650, win_rate: 55, trades: 20, max_drawdown: 325 } },
    trades: [],
  } : undefined),
}))

it('shows the remaining auto pair and excludes retired and stopped option legs from the running count', async () => {
  render(<MemoryRouter><Strategies /></MemoryRouter>)

  const card = async (name: string) => {
    const heading = await screen.findByRole('heading', { name })
    return within(heading.closest('section')!)
  }

  const auto = await card('NIFTY 09:22 Crossover Arm')
  expect(auto.getByText('Running', { exact: true })).toBeInTheDocument()
  expect(auto.getByText('Buy only', { exact: true })).toBeInTheDocument()
  expect(auto.getByText(/After a stop, wait for a trade strictly inside the range/)).toBeInTheDocument()
  expect(auto.getByText(/Lock 50 at \+75 and take profit at \+80/)).toBeInTheDocument()
  expect(auto.queryByText(/EMA crossovers|Long and short|basket target/i)).not.toBeInTheDocument()
  expect(auto.getByText('Backtest · 1Y · NIFTY50-INDEX · 1m')).toBeInTheDocument()
  expect(await auto.findByText('Net P&L')).toBeInTheDocument()
  expect(auto.getByText('55%')).toBeInTheDocument()
  expect(auto.getByRole('link', { name: 'See performance report' })).toHaveAttribute('href', `/strategies/${keys.tp50}`)
  expect(loadPerformance).toHaveBeenCalledWith(
    keys.replay, 1, 'NSE:NIFTY50-INDEX', '1m', expect.anything(), undefined, undefined, 65,
  )
  expect(screen.queryByRole('heading', { name: /^Opening Reference TP/ })).not.toBeInTheDocument()
  expect((await card('13 L strategy')).getByText('Running', { exact: true })).toBeInTheDocument()
})
