import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Sparkline } from './charts'
import { TesterChart } from './TesterChart'

it('renders a backtest with 50,000 trades and all chart series enabled', () => {
  const trades = Array.from({ length: 50_000 }, (_, i) => ({
    number: i + 1,
    direction: 'LONG' as const,
    exit_at: '2026-12-18T10:00:00+05:30',
    pnl: 1,
    cum_pnl: i + 1,
    run_up: 3,
    drawdown: 2,
  }))

  const chart = renderToStaticMarkup(
    <TesterChart trades={trades} buyHold={[{ t: trades[0].exit_at, pnl: -5 }]}
      start="2026-01-01" end="2026-12-18"
      show={{ pnl: true, buyHold: true, excursions: true, drawdowns: true }} />,
  )

  expect(chart).toContain('aria-label="Strategy performance chart"')
  expect(chart).toContain('50,000.00')
})

it('renders the strategy library sparkline for a long trade history', () => {
  const values = Array.from({ length: 150_000 }, (_, i) => i)
  const chart = renderToStaticMarkup(<Sparkline values={values} />)
  expect(chart).toContain('L64.0,2.0')
})
