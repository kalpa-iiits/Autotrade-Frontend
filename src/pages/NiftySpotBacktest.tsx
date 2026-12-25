import { TesterChart } from '../components/TesterChart'
import { fmtDate, fmtNum, fmtQty } from '../components/ui'
import report from '../data/nifty0922Spot2026.json'

const trades = report.trades.map((trade, index) => ({
  ...trade,
  number: index + 1,
  direction: 'LONG' as const,
}))
const series = { pnl: true, buyHold: false, excursions: false, drawdowns: false }

function points(value: number, sign = false): string {
  return `${sign && value > 0 ? '+' : ''}${fmtNum(value)} pts`
}

export default function NiftySpotBacktest() {
  return (
    <section className="card tester" id="performance" aria-labelledby="nifty-spot-replay">
      <header className="tester-head">
        <h2 id="nifty-spot-replay">Backtest data</h2>
        <span className="small muted">09:22 NIFTY 50 spot · Buy only · +{report.targetPoints} fixed TP · {report.entryCutoff} IST entry cutoff</span>
      </header>
      <div className="row">
        <span className="small muted">{fmtDate(report.start)} – {fmtDate(report.end)} · {fmtQty(report.sessions)} sessions</span>
      </div>
      <div className="key-stats">
        <div>
          <div className="label">Gross P&amp;L</div>
          <div className="value pos">{points(report.grossPoints, true)}</div>
        </div>
        <div>
          <div className="label">P&amp;L after 1 pt/trade</div>
          <div className="value pos">{points(report.pointsAfterCost, true)}</div>
        </div>
        <div>
          <div className="label">Max closed-trade drawdown</div>
          <div className="value">{points(report.drawdownPoints)}</div>
        </div>
        <div>
          <div className="label">Trades · Win rate</div>
          <div className="value">{fmtQty(trades.length)} <span className="pct">{fmtNum(report.winRate)}%</span></div>
        </div>
      </div>
      <div className="tester-chart-wrap">
        <h3 className="tester-h">Cumulative gross P&amp;L</h3>
        <TesterChart
          trades={trades} buyHold={[]} start={report.start} end={report.end}
          show={series} height={250} formatPnl={points} pnlLabel="Gross P&L"
        />
      </div>
      <p className="small muted">
        Saved NIFTY 50 replay with five-second candles for {fmtQty(report.fiveSecondSessions)} sessions and one-minute candles elsewhere.
        Simulated market fills include a 0.05-point adverse tick. Take-profit fills use the fixed target.
      </p>
    </section>
  )
}
