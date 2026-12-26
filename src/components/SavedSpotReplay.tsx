import type { ComponentProps } from 'react'
import { TesterChart } from './TesterChart'
import { fmtDate, fmtNum, fmtQty } from './ui'

const series = { pnl: true, buyHold: false, excursions: false, drawdowns: false }

interface SpotReplay {
  start: string
  end: string
  sessions: number
  grossPoints: number
  drawdownPoints: number
  winRate: number
}

function points(value: number, sign = false): string {
  return `${sign && value > 0 ? '+' : ''}${fmtNum(value)} pts`
}

function pnlTone(value: number) {
  return value > 0 ? 'pos' : value < 0 ? 'neg' : ''
}

export function SavedSpotReplay({
  subtitle, report, trades, notes, formatPnl = points, afterCost,
}: {
  subtitle: string
  report: SpotReplay
  trades: ComponentProps<typeof TesterChart>['trades']
  notes: string
  formatPnl?: (value: number, sign?: boolean) => string
  afterCost?: { netPoints: number; costPerTrade: number }
}) {
  return (
    <section className="card tester" id="performance" aria-labelledby="nifty-spot-replay">
      <header className="tester-head">
        <h2 id="nifty-spot-replay">Backtest data</h2>
        <span className="small muted">{subtitle}</span>
      </header>
      <div className="row">
        <span className="small muted">{fmtDate(report.start)} – {fmtDate(report.end)} · {fmtQty(report.sessions)} sessions</span>
      </div>
      <div className="key-stats">
        <div>
          <div className="label">Gross P&amp;L</div>
          <div className={`value ${pnlTone(report.grossPoints)}`}>{formatPnl(report.grossPoints, true)}</div>
        </div>
        {afterCost && <div>
          <div className="label">P&amp;L after {fmtNum(afterCost.costPerTrade)} pt/trade</div>
          <div className={`value ${pnlTone(afterCost.netPoints)}`}>{formatPnl(afterCost.netPoints, true)}</div>
        </div>}
        <div>
          <div className="label">Max gross closed-trade drawdown</div>
          <div className="value">{formatPnl(report.drawdownPoints)}</div>
        </div>
        <div>
          <div className="label">Trades · Win rate</div>
          <div className="value">{fmtQty(trades.length)} <span className="pct">{fmtNum(report.winRate)}%</span></div>
        </div>
      </div>
      <div className="tester-chart-wrap">
        <h3 className="tester-h">Cumulative gross P&amp;L</h3>
        <TesterChart trades={trades} buyHold={[]} start={report.start} end={report.end}
          show={series} height={250} formatPnl={formatPnl} pnlLabel="Gross P&L" />
      </div>
      <p className="small muted">{notes}</p>
    </section>
  )
}
