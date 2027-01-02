import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { CandlestickSeries, HistogramSeries, type IPrimitivePaneRenderer, type ISeriesPrimitive, type SeriesAttachedParameter } from 'lightweight-charts'
import { CandleChart } from './Market'
import { PriceRange } from './PriceRange'

const { getCandles, applyTimeScaleOptions, ruler, priceLine, addChartSeries, applyScaleOptions, applySeriesOptions, candleX, closeData, closeUpdate } = vi.hoisted(() => ({
  getCandles: vi.fn(), applyTimeScaleOptions: vi.fn(),
  addChartSeries: vi.fn(), applyScaleOptions: vi.fn(),
  applySeriesOptions: vi.fn(), candleX: { current: 250 },
  closeData: vi.fn(), closeUpdate: vi.fn(),
  ruler: { current: null as PriceRange | null },
  priceLine: { current: null as ISeriesPrimitive | null },
}))

vi.mock('../api/client', () => ({
  api: { GET: getCandles },
  unwrap: (result: unknown) => result,
  errorMessage: String,
}))

vi.mock('lightweight-charts', () => ({
  CandlestickSeries: {}, HistogramSeries: {}, LineSeries: {}, ColorType: { Solid: 'solid' },
  createChart: () => {
    const priceScale = () => ({ applyOptions: applyScaleOptions })
    const fakeChart = {
      addSeries: (definition: unknown, options: unknown) => {
        addChartSeries(definition, options)
        const isEmaClose = (options as { color?: string })?.color === '#ffffff'
        return {
          priceScale, setData: isEmaClose ? closeData : vi.fn(), update: isEmaClose ? closeUpdate : vi.fn(), applyOptions: applySeriesOptions,
          coordinateToPrice: (y: number) => 200 - y, priceToCoordinate: (price: number) => 200 - price,
          attachPrimitive: (primitive: ISeriesPrimitive) => {
            if (primitive instanceof PriceRange) ruler.current = primitive
            else priceLine.current = primitive
            primitive.attached?.({ chart: fakeChart, series: { priceToCoordinate: (price: number) => 200 - price }, requestUpdate: vi.fn() } as unknown as SeriesAttachedParameter)
          },
          detachPrimitive: () => { ruler.current = null },
        }
      },
      priceScale,
      timeScale: () => ({
        setVisibleLogicalRange: vi.fn(), applyOptions: applyTimeScaleOptions,
        width: () => 400, coordinateToLogical: (x: number) => x, logicalToCoordinate: (logical: number) => logical,
        timeToCoordinate: () => candleX.current,
      }),
      panes: () => [{ getHeight: () => 190 }],
      remove: vi.fn(),
    }
    return fakeChart
  },
}))

it('skips the volume series and uses the space for candles when volume is hidden', async () => {
  getCandles.mockResolvedValue([])
  addChartSeries.mockClear()
  applyScaleOptions.mockClear()
  render(<CandleChart accountId={1} symbol="NFO:TESTCE" tf="1m" showVolume={false} />)
  await screen.findByText('No candles for this range.')
  expect(addChartSeries.mock.calls.some(([definition]) => definition === HistogramSeries)).toBe(false)
  expect(applyScaleOptions).toHaveBeenCalledExactlyOnceWith({ scaleMargins: { top: 0.06, bottom: 0.06 } })
})

it('draws the current price line only between the latest candle and the right scale', async () => {
  addChartSeries.mockClear()
  candleX.current = 250
  const history = [{ time: '2027-01-04T09:59:00+05:30', open: 108, high: 111, low: 107, close: 110, volume: 10 }]
  render(<CandleChart accountId={1} symbol="NFO:TESTCE" tf="1m" shortPriceLine historicalCandles={history} />)
  await act(async () => { await Promise.resolve() })
  expect(addChartSeries).toHaveBeenCalledWith(CandlestickSeries, expect.objectContaining({ priceLineVisible: false }))
  const context = { setLineDash: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn() }
  const target = { useMediaCoordinateSpace: (draw: (scope: unknown) => void) => draw({ context, mediaSize: { width: 400, height: 190 } }) }
  const renderer = priceLine.current?.paneViews?.()[0].renderer()
  renderer?.draw(target as unknown as Parameters<IPrimitivePaneRenderer['draw']>[0])
  expect(context.moveTo).toHaveBeenCalledExactlyOnceWith(250, 90)
  expect(context.lineTo).toHaveBeenCalledExactlyOnceWith(400, 90)
  candleX.current = -25
  renderer?.draw(target as unknown as Parameters<IPrimitivePaneRenderer['draw']>[0])
  expect(context.stroke).toHaveBeenCalledTimes(1)
})

it('draws the white EMA 9 from closes and updates the forming candle from the previous EMA', async () => {
  closeData.mockClear()
  closeUpdate.mockClear()
  getCandles.mockResolvedValue([
    { time: '2027-01-04T09:58:00+05:30', open: 100, high: 109, low: 99, close: 105, volume: 1 },
    { time: '2027-01-04T09:59:00+05:30', open: 106, high: 127, low: 103, close: 120, volume: 1 },
  ])
  const props = { accountId: 1, symbol: 'NFO:TESTCE', tf: '1m' as const, ema9: true }
  const { rerender } = render(<CandleChart {...props} />)
  await act(async () => { await Promise.resolve() })
  expect(screen.getByText('EMA 9 Close')).toBeVisible()
  expect(closeData).toHaveBeenLastCalledWith([
    expect.objectContaining({ value: 105 }), expect.objectContaining({ value: 108 }),
  ])
  const quoteAt = Date.parse('2027-01-04T09:59:30+05:30')
  rerender(<CandleChart {...props} lastPrice={125} quoteAt={quoteAt} />)
  expect(closeUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ value: 109 }))
  rerender(<CandleChart {...props} lastPrice={130} quoteAt={quoteAt + 1} />)
  expect(closeUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ value: 110 }))
})

it('reports a below-EMA close once the minute ends, including when the next tick has not arrived', async () => {
  vi.useFakeTimers()
  try {
    const tickAt = Date.parse('2027-01-04T10:00:30+05:30')
    vi.setSystemTime(tickAt)
    getCandles.mockResolvedValue([
      { time: '2027-01-04T09:59:00+05:30', open: 111, high: 114, low: 110, close: 113, volume: 10 },
    ])
    const below = vi.fn()
    const props = {
      accountId: 1, symbol: 'NFO:TESTCE', tf: '1m' as const, ema9: true, onCloseBelowEmaLow: below,
    }
    const { rerender } = render(<CandleChart {...props} lastPrice={100} quoteAt={tickAt} />)
    await act(async () => { await Promise.resolve() })

    const showEma = screen.getByRole('button', { name: 'Show EMA 9 lines' })
    expect(showEma).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(showEma)
    expect(showEma).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByText('EMA 9 High')).not.toBeInTheDocument()
    expect(screen.queryByText('EMA 9 Close')).not.toBeInTheDocument()
    expect(applySeriesOptions).toHaveBeenLastCalledWith({ visible: false })

    // An intrabar dip does not deactivate if the close recovers.
    expect(below).not.toHaveBeenCalled()
    rerender(<CandleChart {...props} lastPrice={112} quoteAt={tickAt + 1} />)
    await act(async () => vi.advanceTimersByTimeAsync(30_000))
    expect(below).not.toHaveBeenCalled()

    const nextTick = Date.now()
    rerender(<CandleChart {...props} lastPrice={90} quoteAt={nextTick} />)
    await act(async () => vi.advanceTimersByTimeAsync(59_750))
    expect(below).not.toHaveBeenCalled()
    await act(async () => vi.advanceTimersByTimeAsync(250))
    expect(below).toHaveBeenCalledExactlyOnceWith(nextTick + 60_000)
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(below).toHaveBeenCalledTimes(1)
  } finally {
    vi.useRealTimers()
  }
})

it('shows Live in the chart overlay and leaves 10 percent of the plot width on the right', async () => {
  getCandles.mockResolvedValue([])
  const { container } = render(
    <CandleChart accountId={1} symbol="NFO:TESTCE" tf="1m" ema9 liveButtonLabel="Live CE chart" />,
  )

  await screen.findByText('No candles for this range.')
  const overlay = container.querySelector<HTMLElement>('.candles .candle-overlay')!
  expect(within(overlay).getByText('EMA 9 High')).toBeVisible()
  const live = within(overlay).getByRole('button', { name: 'Live CE chart' })
  expect(live).toBeVisible()
  fireEvent.click(live)
  expect(applyTimeScaleOptions).toHaveBeenCalledExactlyOnceWith({ rightOffsetPixels: 40 })
})

it('starts the ruler with Shift, reports instrument ticks, and supports two-click measurements', async () => {
  getCandles.mockResolvedValue([])
  const { container } = render(<CandleChart accountId={1} symbol="NFO:TESTCE" tf="1m" measureButtonLabel="Measure price on CE chart" tickSize={0.05} />)
  await screen.findByText('No candles for this range.')
  const measure = screen.getByRole('button', { name: 'Measure price on CE chart' })
  expect(ruler.current).toBeNull()
  const start = { pointerId: 1, button: 0, clientX: 50, clientY: 100 }
  const chart = container.querySelector('.candle-surface')!
  fireEvent.pointerDown(chart, start)
  expect(measure).toHaveAttribute('aria-pressed', 'false')
  fireEvent.pointerDown(chart, { ...start, shiftKey: true })
  expect(measure).toHaveAttribute('aria-pressed', 'true')
  const surface = container.querySelector('.candle-measure-surface')!
  const up = { ...start, clientX: 120, clientY: 80.02 }
  fireEvent.pointerMove(surface, up)
  expect(screen.getByText('100.00 → 120.00 · +20.00 pts (+20%) · +400 ticks')).toBeInTheDocument()

  const context = {
    fillRect: vi.fn(), strokeRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), stroke: vi.fn(),
    measureText: () => ({ width: 110 }), roundRect: vi.fn(), fill: vi.fn(), fillText: vi.fn(), arc: vi.fn(),
  }
  const target = { useMediaCoordinateSpace: (draw: (scope: unknown) => void) => draw({ context, mediaSize: { width: 400, height: 190 } }) }
  ruler.current?.paneViews()[0].renderer()?.draw(target as unknown as Parameters<IPrimitivePaneRenderer['draw']>[0])
  expect(context.fillRect).toHaveBeenCalledWith(50, 80, 70, 20)
  expect(context.lineTo).toHaveBeenCalledWith(85, 80)
  expect(context.fillText).toHaveBeenCalledWith('+20.00 pts (+20%) · +400 ticks', expect.any(Number), expect.any(Number))

  fireEvent.pointerUp(surface, up)
  fireEvent.pointerDown(surface, { ...start, shiftKey: true })
  fireEvent.pointerUp(surface, start)
  expect(screen.getByText('100.00 · Select the ending price')).toBeVisible()
  const down = { ...start, clientX: 125, clientY: 105 }
  fireEvent.pointerMove(surface, down)
  ruler.current?.paneViews()[0].renderer()?.draw(target as unknown as Parameters<IPrimitivePaneRenderer['draw']>[0])
  expect(context.fillText).toHaveBeenLastCalledWith('-5.00 pts (-5%) · -100 ticks', expect.any(Number), expect.any(Number))
  fireEvent.pointerDown(surface, down)
  fireEvent.pointerUp(surface, down)
  expect(screen.getByText('100.00 → 95.00 · -5.00 pts (-5%) · -100 ticks')).toBeInTheDocument()
  fireEvent.keyDown(surface.parentElement!, { key: 'Escape' })
  expect(measure).toHaveAttribute('aria-pressed', 'false')
  expect(ruler.current).toBeNull()
  expect(screen.queryByText(/-5\.00 pts/)).not.toBeInTheDocument()
})

it('resizes either ruler endpoint and moves the whole range without changing its point difference', async () => {
  getCandles.mockResolvedValue([])
  const { container } = render(<CandleChart accountId={1} symbol="NFO:TESTPE" tf="1m" measureButtonLabel="Measure price on PE chart" tickSize={0.05} />)
  await screen.findByText('No candles for this range.')
  fireEvent.click(screen.getByRole('button', { name: 'Measure price on PE chart' }))
  const surface = container.querySelector('.candle-measure-surface')!
  const pointer = (x: number, y: number) => ({ pointerId: 1, button: 0, clientX: x, clientY: y })
  const drag = (from: ReturnType<typeof pointer>, to: ReturnType<typeof pointer>) => {
    fireEvent.pointerDown(surface, from)
    fireEvent.pointerMove(surface, to)
    fireEvent.pointerUp(surface, to)
  }
  drag(pointer(50, 100), pointer(120, 80))

  fireEvent.pointerMove(surface, pointer(120, 80))
  expect(surface).toHaveStyle({ cursor: 'grab' })
  drag(pointer(120, 80), pointer(140, 75))
  expect(screen.getByText('100.00 → 125.00 · +25.00 pts (+25%) · +500 ticks')).toBeInTheDocument()

  drag(pointer(50, 100), pointer(40, 105))
  expect(screen.getByText('95.00 → 125.00 · +30.00 pts (+31.58%) · +600 ticks')).toBeInTheDocument()

  const inside = pointer(90, 90)
  fireEvent.pointerDown(surface, inside)
  fireEvent.pointerUp(surface, inside)
  expect(screen.getByText('95.00 → 125.00 · +30.00 pts (+31.58%) · +600 ticks')).toBeInTheDocument()
  drag(inside, pointer(100, 85))
  expect(screen.getByText('100.00 → 130.00 · +30.00 pts (+30%) · +600 ticks')).toBeInTheDocument()

  fireEvent.pointerDown(surface, pointer(150, 70))
  fireEvent.pointerMove(surface, pointer(160, 60))
  expect(screen.getByText('100.00 → 140.00 · +40.00 pts (+40%) · +800 ticks')).toBeInTheDocument()
  fireEvent.pointerCancel(surface, pointer(160, 60))
  expect(screen.getByText('100.00 → 130.00 · +30.00 pts (+30%) · +600 ticks')).toBeInTheDocument()
})
