import type { BboQuote } from '../quotes'
import { fmtNum, fmtQty, useNow } from './ui'

export function freshBbo(quote: BboQuote | undefined, streaming: boolean, now: number) {
  const depth = quote?.depth
  return streaming && quote && depth && Math.max(0, now - quote.at) + depth.age_ms <= 1000 ? depth : null
}

export function ArrowBbo({ quote, streaming, label = 'Arrow best bid and offer' }: {
  quote?: BboQuote
  streaming: boolean
  label?: string
}) {
  const depth = freshBbo(quote, streaming, useNow(250).getTime())
  const level = (price?: number, quantity?: number | null) => price
    ? `${fmtNum(price)}${quantity ? ` × ${fmtQty(quantity)}` : ''}`
    : '—'
  return (
    <div className="row tiny mono muted" aria-label={label}>
      <span>Bid {level(depth?.bid, depth?.bid_quantity)}</span>
      <span>Ask {level(depth?.ask, depth?.ask_quantity)}</span>
    </div>
  )
}
