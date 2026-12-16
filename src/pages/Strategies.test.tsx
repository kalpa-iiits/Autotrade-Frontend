import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'
import Strategies from './Strategies'

const keys = vi.hoisted(() => ({
  tp100: 'nifty-open-reference-futures-1pt',
  tp50: 'nifty-open-reference-futures-1pt-tp50',
  intraday: 'nifty-1m-breakout',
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
      { deployment_key: keys.intraday, status: 'running' },
    ] } },
  }),
}))

vi.mock('../strategies', async (importOriginal) => ({
  ...await importOriginal<typeof import('../strategies')>(),
  loadCatalog: async () => ({
    strategies: [
      { key: keys.tp100, label: 'Opening Reference TP 100', tags: [], default_timeframe: '1m' },
      { key: keys.tp50, label: 'Opening Reference TP 50', tags: [], default_timeframe: '1m' },
      { key: keys.intraday, label: 'Intraday Breakout', tags: [], default_timeframe: '5m' },
    ],
    pagination: { page: 1, total_pages: 1, total: 3 },
  }),
  loadPerformance: async () => undefined,
}))

it('shows the remaining auto pair and excludes retired and stopped option legs from the running count', async () => {
  render(<MemoryRouter><Strategies /></MemoryRouter>)

  const card = async (name: string) => {
    const heading = await screen.findByRole('heading', { name })
    return within(heading.closest('section')!)
  }

  const manual = await card('Opening Reference TP 100')
  expect(manual.queryByText('NIFTY EMA 100 Crossover')).not.toBeInTheDocument()
  expect(manual.queryByText(/^Running/)).not.toBeInTheDocument()
  const auto = await card('Opening Reference TP 50')
  expect(auto.getByText('NIFTY EMA 100 Crossover')).toBeInTheDocument()
  expect(auto.getByText('Running', { exact: true })).toBeInTheDocument()
  expect((await card('Intraday Breakout')).getByText('Running', { exact: true })).toBeInTheDocument()
})
