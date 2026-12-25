import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import Strategies from './Strategies'

const keys = vi.hoisted(() => ({
  tp100: 'nifty-open-reference-futures-1pt',
  tp50: 'nifty-open-reference-futures-1pt-tp50',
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
      { key: keys.tp50, label: 'Opening Reference TP 50', tags: [], default_timeframe: '1m' },
      { key: keys.standalone, label: '13 L strategy', tags: [], default_timeframe: '5m' },
    ],
    pagination: { page: 1, total_pages: 1, total: 2 },
  }),
  loadPerformance: async () => undefined,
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
  expect(auto.getByText(/After a stop, re-enter on a fresh break above the high once the option trades strictly inside its range/)).toBeInTheDocument()
  expect(auto.getByText(/Initial stop 5 premium points below that high\. From the entry fill, lock \+50 at \+75, lock \+100 at \+140, and target \+200/)).toBeInTheDocument()
  expect(auto.queryByText(/EMA crossovers|Long and short|basket target/i)).not.toBeInTheDocument()
  expect(auto.getByText('Backtest · NIFTY CE + PE · 1s')).toBeInTheDocument()
  expect(auto.getByText('See strategy details')).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: /^Opening Reference TP/ })).not.toBeInTheDocument()
  expect((await card('13 L strategy')).getByText('Running', { exact: true })).toBeInTheDocument()
})
