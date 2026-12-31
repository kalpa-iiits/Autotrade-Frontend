import { lazy, Suspense, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { brokerTitle, needsLogin, useCurrentAccount } from '../accounts'
import { api, errorMessage, unwrap } from '../api/client'
import type { Account, CatalogStrategy, Instance, RuleKind } from '../api/types'
import { Icon, type IconName } from '../components/icons'
import { Page } from '../components/Page'
import { Card, Empty, ErrorBox, NeedAccount, Note, Pill, Seg, shortSymbol, symbolKind, useLoad } from '../components/ui'
import StrategyTester from './StrategyTester'
import { useSummary } from '../summary'
import { EMA5_DEPLOYMENT, NIFTY_GREEN_CANDLE_ARM, NIFTY_REFERENCE_BREAKOUT_LAUNCHER, OPEN_REFERENCE_DERIVATIVES_DEPLOYMENT, catalogDeploymentKey, isOpeningReferenceDerivatives, openingOptionPairName, openingQuantityValue, sizingBody, sizingDraft, sizingValid, type SizingDraft } from '../strategies'
import { InstrumentInput } from '../components/InstrumentInput'
import { SizingFields } from '../components/SizingFields'
import { resolveParameters, StrategyParameterFields, type ParameterDraft } from '../components/StrategyParameterFields'

const NiftySpotBacktest = lazy(() => import('./NiftySpotBacktest'))

const RULE_LOOK: Record<RuleKind, { icon: IconName; color: string }> = {
  entry_long: { icon: 'market', color: 'var(--profit)' },
  entry_short: { icon: 'trades', color: 'var(--loss)' },
  exit: { icon: 'arrow', color: 'var(--action)' },
  risk: { icon: 'shield', color: 'var(--paper)' },
  filter: { icon: 'info', color: 'var(--muted)' },
}

export default function StrategyDetail() {
  const { key = '' } = useParams()
  const [params] = useSearchParams()
  const account = useCurrentAccount()
  const item = useLoad(() => unwrap<CatalogStrategy>(api.GET('/api/strategies/catalog/{key}', { params: { path: { key } } })), [key])
  const pairName = params.get('mode') === 'manual' ? undefined : openingOptionPairName(key)
  const autoDetails = pairName ? item.data?.opening_option_details : undefined
  const quoteBroker = account?.broker === 'arrow' ? 'Arrow' : account?.broker === 'fyers' ? 'FYERS' : null
  const s = item.data && autoDetails ? {
    ...item.data,
    ...autoDetails,
    rules: quoteBroker ? autoDetails.rules.map((rule) => ({
      ...rule,
      conditions: rule.conditions.map((condition) =>
        condition.replace(/fresh (?:FYERS|streaming) quote/, `fresh ${quoteBroker} quote`)),
    })) : autoDetails.rules,
  } : item.data
  const paperSpotView = key === NIFTY_GREEN_CANDLE_ARM && params.get('mode') === 'paper'
  const greenArm = paperSpotView ? undefined : s?.green_option_arm
  const liveOptions = Boolean(account && greenArm?.brokers.includes(account.broker))
  const launcher = s?.key === NIFTY_REFERENCE_BREAKOUT_LAUNCHER
  const launcherBrokerRequired = launcher && account && !s.required_execution_brokers?.includes(account.broker)
  const deploymentMode = greenArm ? (liveOptions ? 'deploy' : 'options-broker-required')
    : s ? deploymentPanelMode(s, account) : 'none'
  const details = s && greenArm ? {
    ...s, tags: ['NIFTY Options', 'Long only'], rules: greenArm.rules,
    description: greenArm.description ?? 'Buy one ITM NIFTY call or put using its premium chart.',
  } : s
  const showDetails = !pairName || !!autoDetails
  const tester = pairName ? autoDetails?.tester : s?.backtest_unavailable ? undefined : s
  const deployView = pairName ? 'auto' : paperSpotView ? 'paper' : 'manual'

  return (
    <Page
      title={
        <span className="row" style={{ gap: 10 }}>
          <Link to="/strategies" className="muted" style={{ textDecoration: 'none', fontWeight: 400 }}>Strategies</Link>
          <span className="faint" style={{ fontWeight: 400 }}>/</span>
          <span className="mono">{pairName ?? s?.label ?? key}{paperSpotView && ' · Spot Paper'}</span>
        </span>
      }
      sub={details && showDetails ? <Intro s={details} /> : undefined}
      band
    >
      <ErrorBox error={item.error} />
      {!s && !item.error && <div className="muted">Loading…</div>}
      {s && (
        <>
          {deploymentMode === 'backtest-only' && <BacktestOnlyPanel s={s} />}
          {deploymentMode === 'paper-only' && <PaperOnlyPanel account={account} arm={s.key === NIFTY_GREEN_CANDLE_ARM} />}
          {deploymentMode === 'options-broker-required' && greenArm && (
            <Card title="Options broker required" actions={<Link to="/accounts">Open broker accounts</Link>}>
              <p className="small muted">To arm the CE + PE strategy, select an account with {greenArm.brokers.map(brokerTitle).join(' or ')}.</p>
              {account?.broker === 'paper' && <Link className="small" to="?mode=paper">Open the NIFTY spot paper strategy</Link>}
            </Card>
          )}
          {launcherBrokerRequired && <Card title="Options broker required" actions={<Link to="/accounts">Open broker accounts</Link>}>
            <p className="small muted">Select an Arrow or FYERS account to launch the NIFTY option strategies.</p>
          </Card>}
          {deploymentMode === 'deploy' && account && !launcherBrokerRequired && <DeployPanel key={`${account.id}-${s.key}-${deployView}`} s={s} account={account} pairName={pairName} liveOptions={liveOptions} />}
          {pairName && (!account || !tester) && (
            <Suspense fallback={<Card title="Backtest data">Loading the NIFTY spot replay…</Card>}>
              <NiftySpotBacktest />
            </Suspense>
          )}
          {tester && account && <StrategyTester key={`tester-${account.id}-${tester.key}`} s={tester} account={account} />}
          {!account && deploymentMode !== 'options-broker-required' && <NeedAccount />}
          {showDetails && details && (
            <div className="split even" style={{ alignItems: 'start' }}>
              <Rules s={details} />
              {(!launcher || s.params.length > 0) && <Params s={s} showTitles={!!pairName} />}
            </div>
          )}
          {pairName && (
            <Card title="Manual single-contract strategies">
              <div className="row" style={{ gap: 16 }}>
                <Link to={`/strategies/${s.key}?mode=manual`}>50-point target</Link>
                <Link to={`/strategies/${OPEN_REFERENCE_DERIVATIVES_DEPLOYMENT}`}>100-point target</Link>
              </div>
            </Card>
          )}
          {paperSpotView && <Link to={`/strategies/${s.key}`}>Open the CE + PE strategy</Link>}
        </>
      )}
    </Page>
  )
}

/** Under the page title: tags, then what the strategy does. */
function Intro({ s }: { s: CatalogStrategy }) {
  return (
    <div className="strategy-intro">
      <div className="row" style={{ gap: 8 }}>
        {s.tags.map((t) => <Pill key={t}>{t}</Pill>)}
      </div>
      <p>{s.description}</p>
    </div>
  )
}

function Rules({ s }: { s: CatalogStrategy }) {
  return (
    <Card title="Trigger conditions">
      {s.rules.length === 0 && <Empty>This strategy doesn’t describe its rules yet.</Empty>}
      <div className="stack" style={{ gap: 12 }}>
        {s.rules.map((r, i) => {
          const look = RULE_LOOK[r.kind] ?? RULE_LOOK.filter
          return (
            <div key={i} className="inset rule" style={{ borderLeftColor: look.color }}>
              <div className="row" style={{ gap: 8, marginBottom: 8 }}>
                <span style={{ color: look.color, display: 'inline-flex' }}><Icon name={look.icon} size={15} /></span>
                <b>{r.title}</b>
              </div>
              <ul>
                {r.conditions.map((c) => <li key={c}>{c}</li>)}
              </ul>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

function paramText(v: unknown): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'string' && /^\d\d:\d\d:\d\d$/.test(v)) return v.slice(0, 5)
  return v === null || v === undefined ? '—' : String(v)
}

function Params({ s, showTitles }: { s: CatalogStrategy; showTitles: boolean }) {
  return (
    <Card title="Parameters" count={s.params.length} flush>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Setting</th>
              <th className="num">Value</th>
            </tr>
          </thead>
          <tbody>
            {s.params.map((p) => (
              <tr key={p.name}>
                <td style={{ whiteSpace: 'normal' }}>
                  <span className="mono small">{showTitles ? p.title : p.name}</span>
                  {p.description && <div className="sub">{p.description}</div>}
                </td>
                <td className="num">
                  {paramText(p.value)}
                  {paramText(p.value) !== paramText(p.default) && <div className="sub">default {paramText(p.default)}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="table-foot">{s.reference_price !== undefined ? 'Set the reference price for each instrument when deploying or testing.'
        : s.ema_length != null || s.take_profit_points != null ? 'These are the defaults. Adjust supported settings when adding a strategy or running a backtest.'
        : 'Set in backend code (app/strategies/deployments.py); the same for every instance.'}</div>
    </Card>
  )
}

// ---------- deploy ----------

export type DeploymentPanelMode = 'backtest-only' | 'paper-only' | 'deploy' | 'none'

export function deploymentPanelMode(
  strategy: Pick<CatalogStrategy, 'backtest_only' | 'paper_only'>,
  account: Pick<Account, 'broker'> | null | undefined,
): DeploymentPanelMode {
  if (strategy.backtest_only) return 'backtest-only'
  if (strategy.paper_only && account?.broker !== 'paper') return 'paper-only'
  return account ? 'deploy' : 'none'
}

export function BacktestOnlyPanel({ s }: { s: CatalogStrategy }) {
  return (
    <section className="card stack" id="deploy">
      <div>
        <h2 style={{ fontSize: 17 }}>Historical replay only</h2>
        <p className="small muted" style={{ marginTop: 4 }}>
          This full-sample hindsight fit is visible for inspection and backtesting, but it cannot
          be added to an account, started, or used to place broker orders.
        </p>
      </div>
      <Note tone="warn">The 2,899/2,899 result measures the same sessions used to select each date’s trade. It is not an out-of-sample or live result.</Note>
      {s.key === 'nifty-max5-historical-fit-2015-2026' && (
        <div>
          <Link to="/strategies/nifty-max5-forward-paper">
            <button type="button" className="primary">Open forward-trading version</button>
          </Link>
        </div>
      )}
    </section>
  )
}

export function PaperOnlyPanel({ account, arm = false }: { account: Account | null; arm?: boolean }) {
  const selected = account && account.broker !== 'paper'
    ? `${account.label} is a live ${brokerTitle(account.broker)} account.`
    : 'No paper account is selected.'
  return (
    <section className="card stack" id="deploy">
      <div>
        <h2 style={{ fontSize: 17 }}>Paper account required</h2>
        <p className="small muted" style={{ marginTop: 4 }}>
          {selected} This forward-testing strategy can be added and started only on a paper
          account, so it cannot place real-money orders.
        </p>
      </div>
      <Note tone="warn">Create or select a paper account, then return here to {arm ? 'arm the strategy' : 'add the strategy stopped'}.</Note>
      <div>
        <Link to="/accounts">
          <button type="button" className="primary">Open broker accounts</button>
        </Link>
      </div>
    </section>
  )
}

const OPTION_SIDES = ['CE', 'PE'] as const
type OptionSide = typeof OPTION_SIDES[number]

function DeployPanel({ s, account, pairName, liveOptions }: { s: CatalogStrategy; account: Account; pairName?: string; liveOptions: boolean }) {
  const { strategies, reload } = useSummary()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const launcher = s.key === NIFTY_REFERENCE_BREAKOUT_LAUNCHER
  const referenceDerivatives = isOpeningReferenceDerivatives(s.key)
  const includeDerivatives = referenceDerivatives || s.key === EMA5_DEPLOYMENT || s.reference_price !== undefined
  const spotArm = s.key === NIFTY_GREEN_CANDLE_ARM && account.broker === 'paper'
  const optionArm = liveOptions ? s.green_option_arm : undefined
  const autoPair = Boolean(pairName || optionArm)
  const mine = (strategies.data?.strategies ?? []).filter((i) =>
    optionArm ? i.deployment_key === optionArm.key
      : pairName ? i.opening_option && catalogDeploymentKey(i) === s.key : i.deployment_key === s.key,
  )
  const [symbol, setSymbol] = useState(mine.find((i) => !i.opening_option)?.symbol ?? s.default_symbol ?? '')
  const requestedTimeframe = params.get('tf')
  const [timeframe, setTimeframe] = useState(requestedTimeframe && s.timeframes.includes(requestedTimeframe) ? requestedTimeframe : s.default_timeframe)
  const [sizing, setSizing] = useState<SizingDraft>(sizingDraft())
  const [parameterDraft, setParameterDraft] = useState<ParameterDraft>({})
  const parameters = resolveParameters(s, parameterDraft)
  const [openingQuantity, setOpeningQuantity] = useState<Partial<Record<OptionSide, string>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const spotInstance = mine.find((i) => i.status !== 'archived' && i.symbol === s.default_symbol && i.timeframe === s.default_timeframe)
  const armed = spotInstance?.status === 'running'
  const liveArm = optionArm ? mine.find((i) => i.status !== 'archived') : undefined
  const liveArmed = Boolean(liveArm?.active || liveArm?.status === 'running')
  function autoLeg(side: OptionSide) {
    return mine.find((i) => i.opening_option?.side === side)
  }

  function quantityValue(side: OptionSide) {
    if (optionArm) {
      const saved = liveArm?.green_option_arm_units?.[side === 'CE' ? 'ce' : 'pe']
      return openingQuantity[side] ?? (saved == null ? '' : String(saved))
    }
    return openingQuantity[side] ?? openingQuantityValue(autoLeg(side))
  }

  function quantityStep(side: OptionSide) {
    const leg = autoLeg(side)
    return leg?.status === 'running' ? Math.max(1, leg.lot_size) : 1
  }

  const maxQuantity = optionArm?.max_units ?? Math.min(s.max_order_qty, s.max_position)
  const validOpeningQuantity = OPTION_SIDES.every((side) => {
    const value = quantityValue(side)
    const units = Number(value)
    return value === '' || (Number.isInteger(units) && units > 0 && units <= maxQuantity && units % quantityStep(side) === 0)
  })

  async function armPair(e: FormEvent) {
    e.preventDefault()
    const name = optionArm ? s.label : pairName
    if (!name || !validOpeningQuantity || !strategies.data || liveArmed || needsLogin(account)) return
    const quantities = OPTION_SIDES.map((side) => `${side} ${quantityValue(side) ? `${quantityValue(side)} units` : 'one exchange lot'}`)
    const selection = optionArm
      ? 'This enables live option orders after a red premium candle, with one position across both legs.'
      : 'The pair is selected at 09:15:30 IST. From 09:16:00 IST, each option can be bought above its own 09:15:30–09:16:00 candle body high.'
    if (!window.confirm(`Arm ${name} on ${account.label}? ${selection} ${quantities.join(', ')} per trade.`)) return
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      await unwrap(api.POST('/api/strategies/opening-option-pair', { body: {
        account_id: account.id,
        deployment_key: optionArm?.key ?? s.key,
        ce_quantity: openingQuantity.CE === undefined ? undefined : (Number(openingQuantity.CE) || null),
        pe_quantity: openingQuantity.PE === undefined ? undefined : (Number(openingQuantity.PE) || null),
      } }))
      setNote(optionArm ? 'CE + PE is armed. Monitor the shared position in My strategies.'
        : 'CE and PE are armed for the 09:15:30 IST selection. Manage each leg in My strategies.')
      reload()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!parameters) return
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      const inst = await unwrap<Instance & { warning?: string | null }>(
        api.POST('/api/strategies', { body: { deployment_key: s.key, account_id: account.id,
          symbol: launcher ? s.default_symbol ?? symbol.trim() : symbol.trim(),
          timeframe: launcher ? s.default_timeframe : timeframe,
          ...(!launcher ? { ...sizingBody(sizing), ...parameters } : {}) } }),
      )
      setNote(launcher ? 'Launcher added. Start it from My Strategies to watch NIFTY 50.'
        : `Added on ${shortSymbol(inst.symbol)} ${inst.timeframe}, stopped. Start it from My strategies when you’re ready.${inst.warning ? ` Warning: ${inst.warning}` : ''}`)
      reload()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function armSpot(e: FormEvent) {
    e.preventDefault()
    if (!spotArm || busy || armed || !strategies.data || !s.default_symbol) return
    setBusy(true)
    setError(null)
    setNote(null)
    try {
      const instance = spotInstance ?? await unwrap<Instance>(api.POST('/api/strategies', { body: {
        account_id: account.id, deployment_key: s.key, symbol: s.default_symbol, timeframe: s.default_timeframe,
      } }))
      await unwrap<Instance>(api.POST('/api/strategies/{instance_id}/start', { params: { path: { instance_id: instance.id } } }))
      setNote('NIFTY spot is armed for paper trading. Manage it in My strategies.')
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      reload()
      setBusy(false)
    }
  }

  return (
    <div className="split">
      <section className="card stack" id="deploy">
        <div>
          <h2 style={{ fontSize: 17 }}>Deploy on {account.label}</h2>
          {!autoPair && !spotArm && !launcher && <p className="small muted" style={{ marginTop: 4 }}>
            Added stopped. Once started, it places {account.broker === 'paper' ? 'simulated paper orders' : 'real orders'} on this account.
          </p>}
        </div>
        {s.key === 'nifty-max5-forward-paper' && (
          <Note tone="warn">
            Start before 09:15 IST. A cold mid-session start sits out that session. Use at least
            INR 1 crore paper cash to allow the full 325-unit simulated exposure.
          </Note>
        )}
        {spotArm && <form className="stack tight" onSubmit={armSpot}>
          <p className="small muted">NIFTY 50 spot · 1 minute · {s.quantity} paper unit per trade. Entries start at 09:25 IST.</p>
          <div><button type="submit" className="primary" disabled={busy || armed || !strategies.data || !s.default_symbol}>
            {armed ? 'Armed' : busy ? 'Arming…' : 'Arm paper strategy'}
          </button></div>
        </form>}
        {launcher && <form className="stack tight" onSubmit={submit}>
          <p className="small muted">Once started, launches its first NIFTY option pair at 1:30 p.m. IST and starts each selected option strategy with one lot on this account.</p>
          <div><button type="submit" className="primary" disabled={busy}>{busy ? 'Adding…' : 'Add launcher'}</button></div>
        </form>}
        {!autoPair && !spotArm && !launcher && <form className="stack" onSubmit={submit}>
          <div className="row" style={{ alignItems: 'flex-start', gap: 16 }}>
            <label className="field grow" style={{ minWidth: 220 }}>
              Instrument
              <InstrumentInput accountId={account.id} value={symbol} onChange={setSymbol}
                listId={`deploy-instruments-${s.key}`}
                includeOptions={includeDerivatives}
                includeFutures={includeDerivatives} derivativesOnly={referenceDerivatives}
                placeholder={referenceDerivatives ? 'Search futures or options' : undefined} />
              {symbol && <span className="field-note">{symbolKind(symbol)}</span>}
              {referenceDerivatives && <span className="field-note">The reference is the selected contract’s 100-period EMA on completed one-minute candles. Start before 09:20 IST.</span>}
            </label>
            <div className="stack" style={{ gap: 6 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Timeframe</span>
              <Seg label="Timeframe" mono value={timeframe} onChange={setTimeframe} options={s.timeframes.map((t) => ({ value: t, label: t }))} />
            </div>
          </div>
          {s.execution_quantity_locked ? <span className="small">{s.quantity} fixed {s.quantity === 1 ? 'unit' : 'units'} per trade</span>
            : <SizingFields draft={sizing} onChange={setSizing} defaultQty={s.quantity} cap={Math.min(s.max_order_qty, s.max_position)} allowCapital={s.capital_sizing} defaultOneLot={includeDerivatives} />}
          <StrategyParameterFields source={s} draft={parameterDraft} onChange={setParameterDraft} />
          <div className="deploy-submit">
            <button type="submit" className="primary" disabled={busy || !symbol.trim() || !sizingValid(sizing) || !parameters}>{busy ? 'Adding…' : 'Add strategy'}</button>
          </div>
        </form>}
        {pairName && account.broker !== 'fyers' && account.broker !== 'arrow' && <p className="small muted">Choose a FYERS or Arrow account to arm the auto pair.</p>}
        {autoPair && (account.broker === 'fyers' || account.broker === 'arrow') && (
          <form className="stack tight" onSubmit={armPair}>
            <div className="row" style={{ gap: 16 }}>
              {OPTION_SIDES.map((side) => {
                const step = quantityStep(side)
                return (
                  <div key={side} className="stack" style={{ gap: 6 }}>
                    <label className="field">
                      {side} units per trade
                      <input className="mono" type="number" min={step} max={maxQuantity} step={step}
                        placeholder="One exchange lot" value={quantityValue(side)} disabled={Boolean(optionArm && liveArmed)}
                        onChange={(e) => setOpeningQuantity((old) => ({ ...old, [side]: e.target.value }))} />
                    </label>
                  </div>
                )
              })}
            </div>
            <span className="field-note">
              Enter units in whole exchange lots. A blank field uses one exchange lot.
            </span>
            {optionArm && <span className="field-note">The app manages exits and starts square-off at 15:20 IST.</span>}
            {optionArm && needsLogin(account) && <Link className="small" to="/accounts">Log in to {brokerTitle(account.broker)} to arm</Link>}
            <div><button type="submit" disabled={busy || !strategies.data || !validOpeningQuantity || liveArmed || Boolean(optionArm && needsLogin(account))}>
              {liveArmed ? 'Armed' : busy ? 'Arming…' : 'Arm Auto CE + PE'}
            </button></div>
          </form>
        )}
        <ErrorBox error={error} />
        {note && <Note onClose={() => setNote(null)}>{note}</Note>}
      </section>
      {/* As tall as the Deploy card; a longer list scrolls inside it. */}
      <div className="deploy-side">
        <Card title="On this account" count={mine.length} actions={<Link to="/my-strategies" className="small" style={{ textDecoration: 'none' }}>My strategies →</Link>} flush>
          <div className="deploy-rows">
            {mine.length === 0 && <div className="small muted" style={{ padding: '0 18px 18px' }}>Not added on {account.label} yet.</div>}
            {mine.map((i) => (
              <button key={i.id} className="list-row instance-row" onClick={() => navigate('/my-strategies')}>
                <span className={`dot ${i.status === 'running' ? 'good' : i.status === 'error' ? 'bad' : ''}`} />
                <span className="mono grow ellipsis" style={{ textAlign: 'left' }}>
                  {optionArm ? 'NIFTY CE + PE · 1m' : i.opening_option ? `${i.opening_option.side} · ${i.opening_option.selected_on ? shortSymbol(i.symbol) : 'Pending selection'}` : `${shortSymbol(i.symbol)} · ${i.timeframe}`}
                </span>
                <span className="small muted">{((spotArm || optionArm) && i.status === 'running') || (i.opening_option?.armed && i.status === 'stopped') ? 'Armed' : i.status}</span>
                <Icon name="arrow" size={14} className="muted" />
              </button>
            ))}
          </div>
        </Card>
      </div>
    </div>
  )
}
