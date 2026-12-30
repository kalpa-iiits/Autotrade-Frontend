import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { brokerTitle, needsLogin, startBrokerLogin, useCurrentAccount } from '../accounts'
import { api, errorMessage, unwrap } from '../api/client'
import type { Account, CatalogStrategy, Instance, LatencyMetric, LatencySummary, OrdersMessage, Pagination, Signal } from '../api/types'
import { Sparkline } from '../components/charts'
import { Icon } from '../components/icons'
import { Page } from '../components/Page'
import { MarketPill } from '../components/StatusPills'
import {
  Card,
  Empty,
  ErrorBox,
  Modal,
  NeedAccount,
  Note,
  Pill,
  Pnl,
  Seg,
  StatusPill,
  Switch,
  fmtCompact,
  fmtMoney,
  fmtNum,
  fmtQty,
  fmtTime,
  shortSymbol,
  symbolKind,
  useLoad,
} from '../components/ui'
import { useLive } from '../live'
import { DEFAULT_RANGE, EMA5_DEPLOYMENT, NIFTY_GREEN_CANDLE_ARM, NIFTY_REFERENCE_BREAKOUT_LAUNCHER, catalogDeploymentKey, isOpeningReferenceDerivatives, loadCatalog, loadPerformance, loadStrategies, openingOptionPairName, openingQuantityValue, presetRange, testSymbol, testTimeframe, sizingBody, sizingDraft, sizingValid, type SizingDraft } from '../strategies'
import { pnlByStrategy, useSummary } from '../summary'
import { InstrumentInput } from '../components/InstrumentInput'
import { SizingFields } from '../components/SizingFields'
import { resolveParameters, STRATEGY_PARAMETERS, StrategyParameterFields, type ParameterDraft } from '../components/StrategyParameterFields'

export default function Strategies() {
  const account = useCurrentAccount()
  return (
    <Page
      title="Strategies"
      sub="Coded trading strategies — open one for its rules and backtested performance, then add it to My strategies."
      band
      actions={<MarketPill />}
    >
      <Library account={account} />
    </Page>
  )
}

/** The strategy instances added on the selected account: start, stop, edit, signals. */
export function MyStrategies() {
  const account = useCurrentAccount()
  return (
    <Page
      title="My strategies"
      sub="Strategies you’ve added on this account — start or stop them, check their signals and today’s P&L."
      band
      actions={<MarketPill />}
    >
      {account ? <AccountStrategies key={account.id} account={account} /> : <NeedAccount />}
    </Page>
  )
}

// ---------- the strategy list ----------


function Library({ account }: { account: Account | null | undefined }) {
  const [page, setPage] = useState(1)
  const catalog = useLoad(() => loadCatalog(page), [page])
  const { strategies } = useSummary()
  const items = catalog.data?.strategies ?? []
  return (
    <>
      <ErrorBox error={catalog.error} />
      <div className="stack">
        {items.map((s) => (
          <LibraryCard key={`${s.key}-${account?.id}`} s={s} account={account} instances={strategies.data?.strategies} />
        ))}
      </div>
      {catalog.data && items.length === 0 && <Card><Empty>No strategies are defined in code yet (app/strategies/deployments.py).</Empty></Card>}
      {catalog.data && <Pager pagination={catalog.data.pagination} onPage={setPage} />}
    </>
  )
}

function LibraryCard({ s, account, instances }: { s: CatalogStrategy; account: Account | null | undefined; instances: Instance[] | undefined }) {
  const navigate = useNavigate()
  const pairName = openingOptionPairName(s.key)
  const tester = pairName ? s.opening_option_details?.tester : s.backtest_unavailable ? undefined : s
  const tested = account && tester ? testSymbol(account, tester) : null
  const timeframe = testTimeframe(tester ?? s)
  const testerKey = tester?.key
  const fixedQty = tester?.backtest_fixed_quantity
  const canTest = !!testerKey && !!account && !needsLogin(account)
  const perf = useLoad(
    () => (canTest && tested ? loadPerformance(testerKey, account.id, tested, timeframe, presetRange(DEFAULT_RANGE), undefined, undefined, fixedQty) : Promise.resolve(undefined)),
    [testerKey, account?.id, tested, timeframe, fixedQty, canTest],
  )
  const p = perf.data?.summary.all
  const curve = useMemo(() => [0, ...(perf.data?.trades.map((t) => t.cum_pnl) ?? [])], [perf.data])
  const running = (instances ?? []).filter((i) =>
    !i.opening_option?.retired && (!pairName || i.opening_option) &&
    catalogDeploymentKey(i) === s.key && i.status === 'running',
  ).length
  const report = `/strategies/${s.key}`
  const description = pairName ? s.opening_option_details?.description ?? pairName : s.green_option_arm?.description ?? s.description
  const tags = pairName ? ['NIFTY Options', 'Buy only', 'Live ticks'] : s.green_option_arm ? ['NIFTY Options', 'Long only'] : s.tags
  return (
    <section className="card library-card" onClick={() => navigate(report)}>
      <div className="library-info">
        <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
          <h3 className="mono ellipsis"><Link to={report} className="plain-link">{pairName ?? s.label}</Link></h3>
          {running > 0 && <Pill tone="good" dot="good">Running{running > 1 ? ` · ${running}` : ''}</Pill>}
        </div>
        <p className="small muted library-desc">{description}</p>
        <div className="row" style={{ gap: 6 }}>
          {tags.map((t) => <span key={t} className="chip">{t}</span>)}
        </div>
      </div>
      {!s.backtest_unavailable && <div className="library-stats">
        <div className="between">
          <span className="caps tiny">{tester ? `Backtest · ${DEFAULT_RANGE} · ${tested ? shortSymbol(tested) : 'NIFTY 50'} · ${timeframe}` : 'Backtest · Spot + Options'}</span>
        </div>
        {p ? (
          <div className="library-figures">
            <div className="library-curve">{curve.length > 1 && <Sparkline values={curve} width={120} height={40} />}</div>
            <div className="kv-grid" style={{ '--cols': 4 } as React.CSSProperties}>
              <div><div className="k">{perf.data?.pnl_basis === 'gross' ? 'Gross P&L' : 'Net P&L'}</div><Pnl value={p.net_pnl} compact className="library-big" /></div>
              <div><div className="k">Profitable</div><div className="v library-big">{p.win_rate === null ? '—' : `${p.win_rate.toFixed(0)}%`}</div></div>
              <div><div className="k">Trades</div><div className="v library-big">{p.trades}</div></div>
              <div><div className="k">Max DD</div><div className="v library-big">{p.max_drawdown ? fmtCompact(-p.max_drawdown) : '—'}</div></div>
            </div>
          </div>
        ) : (
          <div className="small muted">
            {!tester ? 'Replay the NIFTY index or the selected CE and PE premiums.' : !account ? 'Add a broker account to backtest it.' : !canTest ? 'Log in to the broker to backtest it.' : perf.error ? `Couldn’t backtest: ${perf.error}` : 'Backtesting…'}
          </div>
        )}
      </div>}
      <Link to={report} className="library-go" onClick={(e) => e.stopPropagation()}>
        <span>{tester ? 'See performance report' : 'See strategy details'}</span>
        <Icon name="arrow" size={16} />
      </Link>
    </section>
  )
}

type Filter = 'all' | 'running' | 'stopped'

function Pager({ pagination, onPage }: { pagination: Pagination; onPage(page: number): void }) {
  if (pagination.total === 0) return null
  return (
    <div className="between card" style={{ padding: '10px 14px' }}>
      <button className="sm" disabled={pagination.page <= 1} onClick={() => onPage(pagination.page - 1)}>Previous</button>
      <span className="small muted">Page {pagination.page} of {pagination.total_pages} · {pagination.total} strategies</span>
      <button className="sm" disabled={pagination.page >= pagination.total_pages} onClick={() => onPage(pagination.page + 1)}>Next</button>
    </div>
  )
}

function AccountStrategies({ account }: { account: Account }) {
  const { closedToday, trades, funds } = useSummary()
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [page, setPage] = useState(1)
  const list = useLoad(() => loadStrategies(account.id, page, 5, filter), [account.id, page, filter])
  const reloadList = list.reload
  const [signalsFor, setSignalsFor] = useState<Instance | null>(null)
  const [pushed, setPushed] = useState<Signal | null>(null)

  const onMessage = useCallback((msg: OrdersMessage) => {
    if (msg.type === 'strategy_signal') setPushed(msg.signal)
    if (msg.type === 'strategy_status' || msg.type === 'strategy_opening_reference') void reloadList()
  }, [reloadList])
  useLive(onMessage)

  const d = list.data
  const insts = d?.strategies ?? []
  const counts = d?.pagination.counts ?? { all: 0, running: 0, stopped: 0 }
  const pnl = useMemo(() => pnlByStrategy(closedToday.data, trades.data), [closedToday.data, trades.data])

  function replace(updated: Instance) {
    list.setData((x) => x && { ...x, strategies: x.strategies.map((i) => (i.id === updated.id ? updated : i)) })
    void list.reload() // refresh counts and move cards between filtered pages
  }

  return (
    <>
      {d && <RealOrdersNote account={account} />}
      <ErrorBox error={list.error ?? error} />

      <div className="between">
        <Seg
          label="Filter"
          value={filter}
          onChange={(value) => { setFilter(value); setPage(1) }}
          options={[
            { value: 'all', label: 'All', count: counts.all },
            { value: 'running', label: 'Running', count: counts.running },
            { value: 'stopped', label: 'Stopped', count: counts.stopped },
          ]}
        />
        <span className="small muted">
          Account: <b style={{ color: 'var(--text)', fontWeight: 500 }}>{account.label}</b> ({account.broker === 'paper' ? 'paper' : brokerTitle(account.broker)})
        </span>
      </div>

      {d && counts.all === 0 && (
        <Card>
          <Empty action={<Link to="/strategies"><button className="sm">Browse strategies</button></Link>}>
            No strategies on {account.label} yet. Open one on the Strategies page and add it from its Deploy section.
          </Empty>
        </Card>
      )}
      {d && counts.all > 0 && insts.length === 0 && <Card><Empty>No {filter} strategies.</Empty></Card>}

      <div className="stack">
        {insts.map((inst) => (
          <InstanceCard
            key={inst.id}
            inst={inst}
            account={account}
            availableCapital={funds.data?.cash ?? null}
            todayPnl={pnl.get(inst.label)}
            onChange={replace}
            onRemoved={() => insts.length === 1 && page > 1 ? setPage(page - 1) : void reloadList()}
            onError={setError}
            onSignals={() => setSignalsFor(inst)}
          />
        ))}
      </div>
      {d && <Pager pagination={d.pagination} onPage={setPage} />}

      {signalsFor && (
        <Modal title={`Signal log — ${signalsFor.label}`} onClose={() => setSignalsFor(null)} wide>
          <SignalList instanceId={signalsFor.id} pushed={pushed?.instance_id === signalsFor.id ? pushed : null} />
        </Modal>
      )}
    </>
  )
}

/** What running a strategy means: real orders on this account (a paper account to try one out). */
function RealOrdersNote({ account }: { account: Account }) {
  const paper = account.broker === 'paper'
  return (
    <div className="card row" style={{ gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
      <span className="inset" style={{ padding: 10, display: 'grid', placeItems: 'center', color: paper ? 'var(--paper)' : 'var(--loss)' }}>
        <Icon name="shield" size={20} />
      </span>
      <div className="grow" style={{ minWidth: 280 }}>
        <div className="row" style={{ marginBottom: 4 }}>
          <b>{paper ? 'Running strategies place simulated orders' : 'Running strategies place real orders'}</b>
          {paper ? <Pill tone="warn">Paper account</Pill> : <Pill tone="bad">Live orders</Pill>}
        </div>
        <div className="small muted">
          {paper
            ? <>Paper strategies use Zerodha prices and virtual cash.</>
            : <>Every running strategy sends its orders to {account.label}. To try one without real money, run it on a paper account.</>}
        </div>
      </div>
      <div className="row" style={{ gap: 28 }}>
        <div>
          <div className="caps tiny">Size, limits, logic</div>
          <div className="small">Defined in backend code</div>
        </div>
        <div>
          <div className="caps tiny">You choose</div>
          <div className="small">Account · symbol · timeframe</div>
        </div>
      </div>
    </div>
  )
}

function InstanceCard({
  inst,
  account,
  availableCapital,
  todayPnl,
  onChange,
  onRemoved,
  onError,
  onSignals,
}: {
  inst: Instance
  account: Account
  availableCapital: number | null
  todayPnl: number | undefined
  onChange: (i: Instance) => void
  onRemoved: () => void
  onError: (e: string | null) => void
  onSignals: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [editingQuantity, setEditingQuantity] = useState(false)
  const [symbol, setSymbol] = useState(inst.symbol)
  const [timeframe, setTimeframe] = useState(inst.timeframe)
  const [sizing, setSizing] = useState<SizingDraft>(sizingDraft(inst))
  const savedParameters = inst.params ?? {}
  const [parameterDraft, setParameterDraft] = useState<ParameterDraft>({})
  const parameters = resolveParameters(savedParameters, parameterDraft)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const path = { params: { path: { instance_id: inst.id } } }
  const isRunning = inst.active ?? inst.status === 'running'
  const auto = inst.opening_option
  const launcher = inst.deployment_key === NIFTY_REFERENCE_BREAKOUT_LAUNCHER
  const enabled = isRunning || !!auto?.armed
  const stopped = !enabled && (inst.status === 'stopped' || inst.status === 'error')
  const blocked = needsLogin(account)
  const referenceDerivatives = !!auto || isOpeningReferenceDerivatives(inst.deployment_key)
  const includeDerivatives = referenceDerivatives || inst.deployment_key === EMA5_DEPLOYMENT
    || typeof savedParameters.reference_price === 'number'
  const deploymentKey = catalogDeploymentKey(inst)
  const detailParams = new URLSearchParams({ symbol: inst.symbol })
  if (typeof savedParameters.reference_price !== 'number') detailParams.set('tf', inst.timeframe)
  for (const field of STRATEGY_PARAMETERS) {
    const value = savedParameters[field.key]
    if (typeof value === 'number') detailParams.set(field.query, String(value))
  }
  if (!auto && openingOptionPairName(deploymentKey)) detailParams.set('mode', 'manual')
  if (inst.deployment_key === NIFTY_GREEN_CANDLE_ARM) detailParams.set('mode', 'paper')

  async function act(fn: () => Promise<void>) {
    setBusy(true)
    onError(null)
    try {
      await fn()
    } catch (e) {
      onError(`${inst.label}: ${errorMessage(e)}`)
    } finally {
      setBusy(false)
    }
  }

  function toggle(on: boolean) {
    if (!on) {
      if (launcher && !window.confirm('Stop the NIFTY launcher? Existing option strategies will keep running.')) return
      void act(async () => onChange(await unwrap<Instance>(api.POST('/api/strategies/{instance_id}/stop', path))))
      return
    }
    const size = auto || (inst.deployment_key === EMA5_DEPLOYMENT && inst.size_mode === 'fixed') ? sizeLabel(inst)
      : referenceDerivatives && inst.fixed_quantity === null ? 'one contract lot' : `${inst.sized_quantity ?? inst.quantity} units`
    const where = account.broker === 'paper' ? `${account.label} (paper: simulated orders)` : account.label
    const prompt = auto
      ? `Arm ${auto.side} for 09:15:30 IST? From 09:16:00 IST, it can place buy orders above the reference body high (${size} per trade) on ${where}.`
      : launcher ? `Start the NIFTY launcher on ${where}? Newly selected option strategies will be started for live trading with one lot each.`
      : `Start ${inst.label} on ${inst.symbol}? It places ${account.broker === 'paper' ? 'simulated' : 'real'} orders (${size} per trade) on ${where}.`
    if (!window.confirm(prompt)) return
    void act(async () => onChange(await unwrap<Instance>(api.POST('/api/strategies/{instance_id}/start', path))))
  }

  function save(e: FormEvent) {
    e.preventDefault()
    if (!parameters) return
    const changed = Object.fromEntries(Object.entries(parameters).filter(([key, value]) => savedParameters[key] !== value))
    void act(async () => {
      const updated = await unwrap<Instance & { warning?: string | null }>(
        api.PATCH('/api/strategies/{instance_id}', { ...path, body: { symbol: symbol.trim(), timeframe, ...sizingBody(sizing),
          ...changed } }),
      )
      onChange(updated)
      setEditing(false)
      setNote(updated.warning ?? null)
    })
  }

  function saveQuantity(units: number | null) {
    void act(async () => {
      const updated = await unwrap<Instance>(
        api.PATCH('/api/strategies/{instance_id}', {
          ...path,
          body: { size_mode: 'fixed', fixed_quantity: units },
        }),
      )
      onChange(updated)
      setSizing(sizingDraft(updated))
      setEditingQuantity(false)
      const size = units === null ? 'one exchange lot' : `${fmtQty(units)} units`
      setNote(`Future entries will use ${size} per trade.`)
    })
  }

  function remove() {
    if (!window.confirm(`Remove ${inst.label} on ${inst.symbol} ${inst.timeframe}? Its signal history is kept.`)) return
    void act(async () => {
      await unwrap(api.DELETE('/api/strategies/{instance_id}', path))
      onRemoved()
    })
  }

  const ordersPct = inst.max_orders_per_day ? Math.min(100, ((inst.orders_today ?? 0) / inst.max_orders_per_day) * 100) : 0
  const pos = inst.position ?? 0
  return (
    <section className="card strategy-card">
      <div className="instance-main">
        <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <h3 className="ellipsis"><Link to={`/strategies/${deploymentKey}?${detailParams}`} className="plain-link">{inst.label}</Link></h3>
        </div>
        <p className="small muted instance-desc">{inst.description}</p>
        <div className="actions">
          {!launcher && <button className="sm" onClick={onSignals}>Signal log</button>}
          {!launcher && !auto?.retired && (auto || !referenceDerivatives || isRunning) && <button className="sm" disabled={busy} onClick={() => setEditingQuantity(true)}>
            Edit quantity
          </button>}
          {!launcher && !auto && <button className="sm" disabled={busy || !stopped} onClick={() => {
            if (!editing) setParameterDraft({})
            setEditing(!editing)
          }} title={stopped ? 'Change strategy setup' : 'Stop it first'}>
            Edit setup
          </button>}
          <button className="link danger small" disabled={busy || !stopped} onClick={remove} title={stopped ? '' : 'Stop it first'}>
            Remove
          </button>
        </div>
      </div>

      {launcher ? <div className="instance-mid">
        <div className="k">NIFTY 50</div>
        <div className="v mono">{fmtNum(inst.last_price)}</div>
      </div> : <div className="instance-mid">
        {editing ? (
          <form className="stack tight" onSubmit={save}>
            <label className="field">
              Symbol
              <InstrumentInput accountId={account.id} value={symbol} onChange={setSymbol}
                listId={`edit-instruments-${inst.id}`}
                includeOptions={includeDerivatives}
                includeFutures={includeDerivatives} derivativesOnly={referenceDerivatives}
                placeholder={referenceDerivatives ? 'Search futures or options' : undefined} />
            </label>
            <span className="field-note">{symbolKind(symbol)}</span>
            <div className="caps tiny">Timeframe</div>
            <Seg label="Timeframe" mono value={timeframe} onChange={setTimeframe} options={inst.timeframes.map((t) => ({ value: t, label: t }))} />
            <SizingFields draft={sizing} onChange={setSizing} defaultQty={inst.quantity} cap={Math.min(inst.max_order_qty, inst.max_position)} allowCapital={inst.capital_sizing} defaultOneLot={includeDerivatives} />
            <StrategyParameterFields source={savedParameters} draft={parameterDraft} onChange={setParameterDraft} />
            <div className="row">
              <button type="submit" className="primary sm" disabled={busy || !sizingValid(sizing) || !parameters}>Save</button>
              <button type="button" className="sm" onClick={() => { setEditing(false); setSymbol(inst.symbol); setTimeframe(inst.timeframe); setSizing(sizingDraft(inst)) }}>Cancel</button>
            </div>
          </form>
        ) : (
          <div className="kv-grid" style={{ gridTemplateColumns: 'minmax(0, 1.8fr) minmax(0, 1fr) minmax(0, 0.8fr) minmax(0, 1fr)' }}>
            <div><div className="k">Symbol</div><div className="v" title={inst.symbol}>{auto && !auto.selected_on ? 'Pending selection' : shortSymbol(inst.symbol)}</div></div>
            <div><div className="k">Timeframe</div><div className="v">{inst.timeframe}</div></div>
            <div><div className="k">Size</div><div className="v" title={sizeHint(inst)}>{sizeLabel(inst)}</div></div>
            <div><div className="k">Max pos</div><div className="v">{fmtQty(inst.max_position)}</div></div>
          </div>
        )}
        {!editing && typeof savedParameters.reference_price === 'number' && (
          <div className="small muted">Reference price {savedParameters.reference_price}</div>
        )}
        <div>
          <div className="between small muted" style={{ marginBottom: 6 }}>
            <span>Orders today</span>
            <span className="mono">{inst.orders_today ?? 0} / {inst.max_orders_per_day}</span>
          </div>
          <div className="meter"><span style={{ width: `${ordersPct}%` }} /></div>
          <div className="small muted" style={{ marginTop: 8 }}>
            Position <span className="mono" style={{ color: 'var(--text)' }}>{pos > 0 ? `Long ${fmtQty(pos)}` : pos < 0 ? `Short ${fmtQty(-pos)}` : 'Flat'}</span>
            {' · '}Last <span className="mono" style={{ color: 'var(--text)' }}>{fmtNum(inst.last_price)}</span>
            {STRATEGY_PARAMETERS.map((field) => {
              const value = savedParameters[field.key]
              return typeof value === 'number' ? <span key={field.key}>{' · '}{field.summary(value)}</span> : null
            })}
          </div>
        </div>
      </div>}

      <div className="instance-side">
        <div className="row" style={{ flexWrap: 'nowrap', gap: 10 }}>
          <span className={`small ${inst.status === 'error' ? 'neg' : isRunning ? 'pos' : 'muted'}`} style={{ fontWeight: 500 }}>
            {inst.status === 'error' ? (isRunning ? 'Error · retrying' : 'Error') : auto?.retired ? (isRunning ? 'Exits only' : 'Retired') : isRunning ? 'Running' : enabled ? 'Armed' : 'Stopped'}
          </span>
          {!auto?.retired && <Switch on={enabled} label={auto ? (enabled ? 'Disarm' : 'Arm') : (enabled ? 'Stop' : 'Start')} onChange={toggle} disabled={busy || (!enabled && (!stopped || (!auto && blocked)))} />}
        </div>
        {auto && enabled && <span className="small muted">{auto.status ?? 'Waiting for 09:15:30 selection'}</span>}
        {!launcher && <div style={{ textAlign: 'right' }}>
          <div className="small muted">Today</div>
          <Pnl value={todayPnl ?? null} className="figure md" />
        </div>}
      </div>

      {(blocked && !isRunning) || inst.last_error || note ? (
        <div className="instance-full stack tight">
          {blocked && !isRunning && (
            <div className="alert warn">
              <span className="dot warn" style={{ marginTop: 6 }} />
              <div className="grow">
                {brokerTitle(account.broker)} is not logged in today — this strategy can’t start.{' '}
                <button className="link" onClick={() => void startBrokerLogin(account.id).catch((e) => onError(errorMessage(e)))}>
                  Log in
                </button>
              </div>
            </div>
          )}
          {inst.last_error && <ErrorBox error={inst.last_error} />}
          {note && <Note tone="warn" onClose={() => setNote(null)}>{note}</Note>}
        </div>
      ) : null}

      {editingQuantity && (
        <QuantityModal
          inst={inst}
          availableCapital={availableCapital}
          busy={busy}
          onSave={saveQuantity}
          onClose={() => setEditingQuantity(false)}
        />
      )}
    </section>
  )
}

function QuantityModal({
  inst,
  availableCapital,
  busy,
  onSave,
  onClose,
}: {
  inst: Instance
  availableCapital: number | null
  busy: boolean
  onSave: (units: number | null) => void
  onClose: () => void
}) {
  const auto = inst.opening_option
  const lotSize = auto && inst.status !== 'running' ? 1 : Math.max(inst.lot_size, 1)
  const currentTotal = inst.sized_quantity ?? inst.fixed_quantity ?? inst.quantity
  const [value, setValue] = useState(auto ? openingQuantityValue(inst) : String(Math.max(lotSize, Math.ceil(currentTotal / lotSize) * lotSize)))
  const units = auto && value === '' ? null : Number(value)
  const maxTotal = Math.min(inst.max_order_qty, inst.max_position)
  const exceedsLimit = units !== null && units > maxTotal
  const invalidLot = units !== null && (!Number.isInteger(units) || units < 1 || units % lotSize !== 0)
  // For direct instruments the latest execution price gives a useful pre-save capital check.
  // Derivative strategies select the actual option contract later, so its broker remains the
  // final margin authority when the future order is submitted.
  const estimate = inst.capital_sizing && inst.last_price && units ? inst.last_price * units : null
  const overCapital = estimate !== null && availableCapital !== null && estimate > availableCapital
  const invalid = invalidLot || exceedsLimit || overCapital

  return (
    <Modal title={`Edit quantity — ${inst.label}`} onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (!invalid) onSave(units) }}>
        <label className="field">
          Units per trade
          <input
            autoFocus
            className="mono"
            type="number"
            min={lotSize}
            max={maxTotal}
            step={lotSize}
            placeholder={auto ? 'One exchange lot' : undefined}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-label="Units per trade"
          />
          {lotSize > 1 && <span className="field-note">Enter a multiple of {fmtQty(lotSize)} units.</span>}
          {auto && lotSize === 1 && <span className="field-note">Enter units in whole exchange lots. Leave blank for one lot.</span>}
        </label>
        <div className="inset" style={{ padding: 14 }}>
          <div className="between tiny muted" style={{ marginTop: 8 }}>
            <span>Maximum</span>
            <span>{fmtQty(maxTotal)} units</span>
          </div>
          <div className="between tiny muted" style={{ marginTop: 6 }}>
            <span>Available capital</span>
            <span>{availableCapital === null ? 'Checked by broker at order time' : fmtMoney(availableCapital)}</span>
          </div>
          {estimate !== null && (
            <div className={`between tiny ${overCapital ? 'neg' : 'muted'}`} style={{ marginTop: 6 }}>
              <span>Estimated capital at {fmtNum(inst.last_price)}</span>
              <span>{fmtMoney(estimate)}</span>
            </div>
          )}
        </div>
        {exceedsLimit && <Note tone="bad">Quantity exceeds this strategy’s {fmtQty(maxTotal)}-unit limit.</Note>}
        {overCapital && <Note tone="bad">This quantity needs about {fmtMoney(estimate)}, more than the available {fmtMoney(availableCapital)}.</Note>}
        <p className="small muted">
          This updates the strategy’s execution size for future orders only. Open positions, existing orders, signals, and trade history stay unchanged.
        </p>
        <div className="row">
          <button type="submit" className="primary" disabled={busy || invalid}>Save quantity</button>
          <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
        </div>
      </form>
    </Modal>
  )
}

function sizeLabel(inst: Instance): string {
  if (inst.size_mode === 'capital') return `${fmtCompact(inst.capital_per_trade ?? 0)}/trade`
  if ((inst.opening_option || inst.deployment_key === EMA5_DEPLOYMENT || isOpeningReferenceDerivatives(inst.deployment_key)) &&
      inst.fixed_quantity === null && inst.sized_quantity === null) {
    const quantity = inst.opening_option ? openingQuantityValue(inst) : ''
    return quantity ? `~${fmtQty(Number(quantity))} units` : '1 contract lot'
  }
  const n = inst.sized_quantity ?? inst.fixed_quantity ?? inst.quantity
  return `${fmtQty(n)} unit${n === 1 ? '' : 's'}`
}

function sizeHint(inst: Instance): string {
  if (inst.opening_option) return `${sizeLabel(inst)} per entry`
  if ((inst.deployment_key === EMA5_DEPLOYMENT || isOpeningReferenceDerivatives(inst.deployment_key)) &&
      inst.fixed_quantity === null && inst.sized_quantity === null) return 'One exchange lot per trade'
  if (inst.size_mode !== 'capital') return `Fixed: ${fmtQty(inst.sized_quantity ?? inst.quantity)} units per trade`
  const at = inst.sized_quantity !== null && inst.last_price ? ` — ${fmtQty(inst.sized_quantity)} units at ${fmtNum(inst.last_price)}` : ''
  return `Capital: ${fmtMoney(inst.capital_per_trade)} per trade, up to ${fmtQty(Math.min(inst.max_order_qty, inst.max_position))} units${at}`
}

function SignalList({ instanceId, pushed }: { instanceId: number; pushed: Signal | null }) {
  const signals = useLoad(
    () => unwrap<Signal[]>(api.GET('/api/strategies/{instance_id}/signals', { params: { path: { instance_id: instanceId }, query: { limit: 100 } } })),
    [instanceId],
  )
  const latency = useLoad(
    () => unwrap<LatencySummary>(api.GET('/api/strategies/{instance_id}/latency', { params: { path: { instance_id: instanceId }, query: { limit: 100 } } })),
    [instanceId],
  )

  useEffect(() => {
    if (pushed) {
      signals.setData((s) => (s?.some((x) => x.id === pushed.id) ? s : [pushed, ...(s ?? [])]))
      const refresh = window.setTimeout(() => void latency.reload(), 1000)
      return () => window.clearTimeout(refresh)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pushed])

  return (
    <>
      <ErrorBox error={signals.error} />
      <ErrorBox error={latency.error} />
      {latency.data && latency.data.measured_signals > 0 && (
        <Note>
          Execution latency across {latency.data.measured_signals} measured order{latency.data.measured_signals === 1 ? '' : 's'}:
          {' '}submit {latencyLabel(latency.data.submit)}, acknowledgement {latencyLabel(latency.data.acknowledgement)}, fill {latencyLabel(latency.data.fill)}.
        </Note>
      )}
      {!!latency.data?.tick_to_dispatch?.samples && (
        <Note>Tick receipt to broker dispatch {latencyLabel(latency.data.tick_to_dispatch, true)}.</Note>
      )}
      {latency.data?.decision_to_arrow_sdk && (
        <Note>
          Decision to Arrow SDK start {latencyLabel(latency.data.decision_to_arrow_sdk, true)}.
          {' '}{latency.data.arrow_sdk_within_1ms} of {latency.data.decision_to_arrow_sdk.samples} within 1 ms.
        </Note>
      )}
      {latency.data && latency.data.window_signals > 0 && latency.data.measured_signals === 0 && (
        <Note tone="warn">Latency measurement is ready. Existing orders predate monotonic tracing; results will appear after the next live order.</Note>
      )}
      {signals.data?.length === 0 && <Empty>No signals yet. Start the strategy and they show up here as it trades.</Empty>}
      {!!signals.data?.length && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Side</th>
                <th className="num">Qty</th>
                <th className="num">Price</th>
                <th>Outcome</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {signals.data.map((s) => (
                <tr key={s.id}>
                  <td className="mono small">{fmtTime(s.at)}</td>
                  <td><span className={`tag ${s.side === 'BUY' ? 'buy' : 'sell'}`}>{s.side}</span></td>
                  <td className="num">{fmtQty(s.quantity)}</td>
                  <td className="num">{fmtNum(s.price)}</td>
                  <td>
                    <StatusPill status={s.outcome} />
                  </td>
                  <td className="small" style={{ whiteSpace: 'normal', minWidth: 220 }}>
                    {s.reason}
                    {s.message && <div className="sub">{s.message}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function latencyLabel(metric: LatencyMetric, includeP99 = false): string {
  if (!metric.samples || metric.p50_ms === null || metric.p95_ms === null) return 'waiting for data'
  const tail = includeP99 && metric.p99_ms != null ? `, p99 ${fmtLatency(metric.p99_ms)}` : ''
  return `p50 ${fmtLatency(metric.p50_ms)}, p95 ${fmtLatency(metric.p95_ms)}${tail}`
}

function fmtLatency(ms: number): string {
  if (ms < 1) return `${Math.round(ms * 1000)}µs`
  if (ms < 100) return `${ms.toFixed(1)}ms`
  return `${Math.round(ms)}ms`
}
