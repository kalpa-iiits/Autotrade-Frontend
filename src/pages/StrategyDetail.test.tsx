import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { Account, CatalogStrategy } from '../api/types'
import {
  BacktestOnlyPanel,
  PaperOnlyPanel,
  deploymentPanelMode,
} from './StrategyDetail'

const paper = { broker: 'paper' } as Account
const live = { broker: 'zerodha', label: 'Main Zerodha' } as Account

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
})
