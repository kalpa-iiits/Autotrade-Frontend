import type { IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, UTCTimestamp } from 'lightweight-charts'

type PricePoint = { time: UTCTimestamp; price: number; color: string }

export function currentPriceLine(latest: () => PricePoint | null): ISeriesPrimitive {
  let attached: SeriesAttachedParameter | null = null
  const view: IPrimitivePaneView = {
    renderer: () => ({
      draw(target) {
        const point = latest()
        if (!attached || !point) return
        const x = attached.chart.timeScale().timeToCoordinate(point.time)
        const y = attached.series.priceToCoordinate(point.price)
        if (x === null || y === null) return

        target.useMediaCoordinateSpace(({ context, mediaSize }) => {
          if (x < 0 || x >= mediaSize.width) return
          context.strokeStyle = point.color
          context.lineWidth = 1
          context.setLineDash([4, 4])
          context.beginPath()
          context.moveTo(x, y)
          context.lineTo(mediaSize.width, y)
          context.stroke()
        })
      },
    }),
  }
  return {
    attached: (params) => { attached = params },
    detached: () => { attached = null },
    paneViews: () => [view],
  }
}
