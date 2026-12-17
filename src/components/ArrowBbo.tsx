import type { Quote } from '../quotes'
import { fmtNum, fmtQty, useNow } from './ui'

export function ArrowBbo({ quote, streaming }: { quote?: Quote; streaming: boolean }) {
  const now = useNow(250).getTime()
  const depth = streaming && quote?.depth && Math.max(0, now - quote.at) + quote.depth.age_ms <= 1000
    ? quote.depth
    : null
  const level = (price?: number, quantity?: number | null) => price
    ? `${fmtNum(price)}${quantity ? ` × ${fmtQty(quantity)}` : ''}`
    : '—'
  return (
    <div className="row tiny mono muted" aria-label="Arrow best bid and offer">
      <span>Bid {level(depth?.bid, depth?.bid_quantity)}</span>
      <span>Ask {level(depth?.ask, depth?.ask_quantity)}</span>
    </div>
  )
}
