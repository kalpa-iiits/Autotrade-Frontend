import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter } from 'lightweight-charts'

export type PriceAnchor = { logical: Logical; price: number }
export type Measurement = { from: PriceAnchor; to?: PriceAnchor }
export type CompleteMeasurement = Required<Measurement>
export type RangeTarget = 'from' | 'to' | 'body'

const HANDLE_RADIUS = 4
const HANDLE_HIT_RADIUS = 10

const points = new Intl.NumberFormat('en-IN', { signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const percent = new Intl.NumberFormat('en-IN', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2 })
const ticks = new Intl.NumberFormat('en-IN', { signDisplay: 'exceptZero', maximumFractionDigits: 0 })

export function rangeLabel(from: PriceAnchor, to: PriceAnchor, tickSize?: number) {
  const change = to.price - from.price
  const tickLabel = tickSize ? ` · ${ticks.format(change / tickSize)} ticks` : ''
  return `${points.format(change)} pts (${percent.format(change / from.price)})${tickLabel}`
}

export function moveRange(range: CompleteMeasurement, target: RangeTarget, grab: PriceAnchor, cursor: PriceAnchor, minPrice: number) {
  const barDelta = cursor.logical - grab.logical
  const lowest = target === 'body' ? Math.min(range.from.price, range.to.price) : range[target].price
  const priceDelta = Math.max(cursor.price - grab.price, minPrice - lowest)
  const translate = (anchor: PriceAnchor): PriceAnchor => ({
    logical: (anchor.logical + barDelta) as Logical,
    price: Number((anchor.price + priceDelta).toFixed(8)),
  })
  return {
    from: target === 'to' ? range.from : translate(range.from),
    to: target === 'from' ? range.to : translate(range.to),
  }
}

export class PriceRange implements ISeriesPrimitive {
  private attachedTo: SeriesAttachedParameter | null = null
  private measurement: Measurement | null = null
  private tickSize?: number

  private project(anchor: PriceAnchor) {
    if (!this.attachedTo) return null
    const { chart, series } = this.attachedTo
    const x = chart.timeScale().logicalToCoordinate(anchor.logical)
    const y = series.priceToCoordinate(anchor.price)
    return x === null || y === null ? null : { x, y }
  }

  hitTestRange(x: number, y: number): RangeTarget | null {
    if (!this.measurement?.to) return null
    const from = this.project(this.measurement.from)
    const to = this.project(this.measurement.to)
    if (!from || !to) return null
    const fromDistance = Math.hypot(x - from.x, y - from.y)
    const toDistance = Math.hypot(x - to.x, y - to.y)
    if (Math.min(fromDistance, toDistance) <= HANDLE_HIT_RADIUS) return fromDistance <= toDistance ? 'from' : 'to'
    const padding = 4
    if (x >= Math.min(from.x, to.x) - padding && x <= Math.max(from.x, to.x) + padding
      && y >= Math.min(from.y, to.y) - padding && y <= Math.max(from.y, to.y) + padding) return 'body'
    return null
  }

  private readonly renderer: IPrimitivePaneRenderer = {
    draw: (target) => {
      if (!this.measurement) return
      const { from, to } = this.measurement
      const start = this.project(from)
      const end = to ? this.project(to) : start
      if (!start || !end) return
      const { x: startX, y: startY } = start
      const { x: endX, y: endY } = end

      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        const color = '#9b94ff'
        const left = Math.min(startX, endX)
        const top = Math.min(startY, endY)
        const width = Math.abs(endX - startX)
        const height = Math.abs(endY - startY)
        const midX = (startX + endX) / 2

        if (to) {
          ctx.fillStyle = 'rgba(124, 104, 255, 0.18)'
          ctx.fillRect(left, top, width, height)
          ctx.strokeStyle = color
          ctx.lineWidth = 1.5
          ctx.strokeRect(left, top, width, height)

          if (height > 1) {
            const direction = Math.sign(endY - startY)
            const head = Math.min(8, height / 2)
            ctx.beginPath()
            ctx.moveTo(midX, startY)
            ctx.lineTo(midX, endY)
            ctx.moveTo(midX - head, endY - direction * head)
            ctx.lineTo(midX, endY)
            ctx.lineTo(midX + head, endY - direction * head)
            ctx.stroke()
          }

          const label = rangeLabel(from, to, this.tickSize)
          ctx.font = '12px ui-monospace, monospace'
          const labelWidth = ctx.measureText(label).width + 16
          const labelHeight = 24
          const x = Math.max(4, Math.min(midX - labelWidth / 2, mediaSize.width - labelWidth - 4))
          const y = Math.max(4, Math.min(top >= 32 ? top - 30 : top + 6, mediaSize.height - labelHeight - 4))
          ctx.fillStyle = '#24213c'
          ctx.beginPath()
          ctx.roundRect(x, y, labelWidth, labelHeight, 5)
          ctx.fill()
          ctx.fillStyle = '#f0efff'
          ctx.textBaseline = 'middle'
          ctx.fillText(label, x + 8, y + labelHeight / 2)
        }

        ctx.fillStyle = '#24213c'
        ctx.strokeStyle = color
        ctx.lineWidth = 1.5
        for (const [x, y] of to ? [[startX, startY], [endX, endY]] : [[startX, startY]]) {
          ctx.beginPath()
          ctx.arc(x, y, HANDLE_RADIUS, 0, 2 * Math.PI)
          ctx.fill()
          ctx.stroke()
        }
      })
    },
  }
  private readonly views: IPrimitivePaneView[] = [{ zOrder: () => 'top', renderer: () => this.renderer }]

  attached(param: SeriesAttachedParameter) { this.attachedTo = param }
  detached() { this.attachedTo = null }
  paneViews() { return this.views }

  setMeasurement(measurement: Measurement | null, tickSize?: number) {
    this.measurement = measurement
    this.tickSize = tickSize
    this.attachedTo?.requestUpdate()
  }
}
