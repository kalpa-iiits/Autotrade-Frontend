import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import Accounts from './Accounts'
import { ArrowBbo } from '../components/ArrowBbo'

const { post, login, reload, select } = vi.hoisted(() => ({
  post: vi.fn(),
  login: vi.fn(),
  reload: vi.fn(),
  select: vi.fn(),
}))

vi.mock('../accounts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../accounts')>(),
  useAccounts: () => ({ accounts: [], reload, select }),
  useCurrentAccount: () => null,
  startBrokerLogin: login,
}))
vi.mock('../strategies', () => ({ loadStrategies: async () => ({ strategies: [] }) }))
vi.mock('../api/client', () => ({
  api: {
    GET: async () => ({ arrow: {
      credentials: ['app_id', 'app_secret', 'checksum_id', 'arrow_user_id', 'arrow_password', 'totp_secret'],
      optional_credentials: ['arrow_password', 'totp_secret'],
      options: {}, daily_login: true, postback_path: '/api/arrow/postback/1/private-test-url',
    } }),
    POST: post,
  },
  unwrap: async (response: Promise<unknown>) => response,
  errorMessage: String,
}))

describe('standalone Arrow account', () => {
  it('shows the Arrow callback and sends the developer credentials before opening login', async () => {
    post.mockResolvedValue({ id: 72, broker: 'arrow', needs_daily_login: true })
    render(<MemoryRouter><Accounts /></MemoryRouter>)
    expect(await screen.findByRole('button', { name: /Arrow.*50 ms BBO/ })).toBeVisible()
    expect(screen.getByDisplayValue(window.location.origin + '/auth/arrow/callback')).toBeVisible()
    expect(screen.getByDisplayValue(window.location.origin + '/api/arrow/postback/1/private-test-url')).toBeVisible()
    const password = screen.getByLabelText(/Arrow login password/)
    expect(password).toHaveAttribute('type', 'password')
    expect(password).not.toBeRequired()
    expect(screen.getByLabelText(/TOTP key/)).not.toBeRequired()
    fireEvent.change(screen.getByLabelText('Arrow app ID'), { target: { value: 'app' } })
    fireEvent.change(screen.getByLabelText('Arrow app secret'), { target: { value: 'secret' } })
    fireEvent.change(screen.getByLabelText('Arrow checksum ID'), { target: { value: 'checksum' } })
    fireEvent.change(screen.getByLabelText('Arrow user ID'), { target: { value: 'user' } })
    fireEvent.click(screen.getByRole('button', { name: /Save & log in to Arrow/ }))
    await waitFor(() => expect(login).toHaveBeenCalledWith(72))
    expect(post).toHaveBeenCalledWith('/api/accounts', {
      body: {
        broker: 'arrow', label: 'Arrow — main', options: {},
        credentials: { app_id: 'app', app_secret: 'secret', checksum_id: 'checksum', arrow_user_id: 'user' },
      },
    })
  })

  it('shows streamed best prices and quantities and clears stale quotes', () => {
    const quote = {
      ltp: 100, history: [], at: Date.now(),
      depth: { bid: 100, ask: 101, bid_quantity: 25, ask_quantity: 50, age_ms: 10 },
    }
    const { rerender } = render(<ArrowBbo quote={quote} streaming />)
    expect(screen.getByText(/Bid 100.*× 25/)).toBeVisible()
    expect(screen.getByText(/Ask 101.*× 50/)).toBeVisible()
    rerender(<ArrowBbo quote={{ ...quote, at: Date.now() - 2000 }} streaming />)
    expect(screen.getByText('Bid —')).toBeVisible()
    expect(screen.getByText('Ask —')).toBeVisible()
  })
})
