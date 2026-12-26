import { SavedSpotReplay } from '../components/SavedSpotReplay'
import { fmtQty } from '../components/ui'
import report from '../data/nifty0922Spot2026.json'

const trades = report.trades.map((trade, index) => ({
  ...trade,
  number: index + 1,
  direction: 'LONG' as const,
}))

export default function NiftySpotBacktest() {
  return (
    <SavedSpotReplay
      subtitle={`09:22 NIFTY 50 spot · Buy only · +${report.targetPoints} fixed TP · ${report.entryCutoff} IST entry cutoff`}
      report={report}
      afterCost={{ netPoints: report.pointsAfterCost, costPerTrade: 1 }}
      trades={trades}
      notes={`Saved NIFTY 50 replay with five-second candles for ${fmtQty(report.fiveSecondSessions)} sessions and one-minute candles elsewhere. Simulated market fills include a 0.05-point adverse tick. Take-profit fills use the fixed target.`}
    />
  )
}
