/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PageFooterProvider } from '@/components/layout/components/page-footer'
import { UserModelUsageReport } from '@/features/dashboard/components/users/user-model-usage-report'
import { api } from '@/lib/api'
import { useSystemConfigStore } from '@/stores/system-config-store'

const REPORT_URL = '/api/data/user-models'
const OPTIONS_URL = '/api/data/user-models/options'
const USER_URL_PREFIX = '/api/user/'
const LOG_URL_PREFIX = '/api/log?'

interface ReportPayload {
  items: Record<string, unknown>[]
  total: number
  summary?: Record<string, number>
}

let client: QueryClient
let reportResponses: Array<ReportPayload | Error>
let userDetailResponder: ((url: string) => Promise<unknown>) | undefined
let userBreakdownResponder: ((url: string) => Promise<unknown>) | undefined
let userLogsResponder: ((url: string) => Promise<unknown>) | undefined

function requestedUrls(): string[] {
  return vi
    .mocked(api.get)
    .mock.calls.map((call) => String(call[0]))
    .filter((url) => url.startsWith(REPORT_URL))
}

function allRequestedUrls(): string[] {
  return vi.mocked(api.get).mock.calls.map((call) => String(call[0]))
}

beforeEach(() => {
  reportResponses = []
  userDetailResponder = undefined
  userBreakdownResponder = undefined
  userLogsResponder = undefined
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
    if (url.startsWith(`${OPTIONS_URL}?`)) {
      return { data: { success: true, data: [] } }
    }
    if (url.startsWith(USER_URL_PREFIX)) {
      if (userDetailResponder) return userDetailResponder(url)
      return { data: { success: false, message: 'not mocked' } }
    }
    if (url.startsWith(LOG_URL_PREFIX)) {
      if (userLogsResponder) return userLogsResponder(url)
      return { data: { success: true, data: { items: [], total: 0 } } }
    }
    if (url.startsWith(`${REPORT_URL}?`)) {
      const search = new URLSearchParams(url.slice(`${REPORT_URL}?`.length))
      if (search.has('user_id') && userBreakdownResponder) {
        return userBreakdownResponder(url)
      }
      const next = reportResponses.shift()
      if (!next) throw new Error('No report response queued')
      if (next instanceof Error) throw next
      return { data: { success: true, data: next } }
    }
    throw new Error(`Unexpected report request: ${url}`)
  })
})

afterEach(() => {
  cleanup()
  client.clear()
  useSystemConfigStore.setState(useSystemConfigStore.getInitialState(), true)
})

function renderReport(
  enabled = true,
  callbacks?: {
    onOpenUsageLogs?: (params: {
      username: string
      model?: string
      start: number
      end: number
    }) => void
    onOpenUserManage?: (username: string) => void
  }
) {
  function Fixture() {
    const [footer, setFooter] = useState<HTMLDivElement | null>(null)
    return (
      <PageFooterProvider container={footer}>
        <UserModelUsageReport
          enabled={enabled}
          onOpenUsageLogs={callbacks?.onOpenUsageLogs}
          onOpenUserManage={callbacks?.onOpenUserManage}
        />
        <div ref={setFooter} />
      </PageFooterProvider>
    )
  }

  return render(
    <QueryClientProvider client={client}>
      <Fixture />
    </QueryClientProvider>
  )
}

describe('user model usage report', () => {
  it('issues no request and renders nothing when the admin gate is closed', async () => {
    renderReport(false)

    await act(async () => {
      await Promise.resolve()
    })

    expect(requestedUrls()).toEqual([])
    expect(
      screen.queryByRole('group', { name: 'Total Tokens' })
    ).not.toBeInTheDocument()
  })

  it('shows the shared failure state instead of empty totals when the request fails', async () => {
    reportResponses.push(new Error('usage backend offline'))
    renderReport()

    expect(await screen.findByText('usage backend offline')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible()
    // A failed request must not be reported as a real zero result.
    expect(
      screen.queryByRole('group', { name: 'Total Tokens' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText('No recorded usage found')
    ).not.toBeInTheDocument()
  })

  it('renders the all-result totals and rows from the report payload', async () => {
    reportResponses.push({
      items: [
        {
          user_id: 7,
          username: 'alice',
          model_name: 'gpt-4o',
          token_used: 1200,
          cache_read_tokens: 300,
          cache_creation_tokens: 40,
          quota: 500000,
        },
      ],
      total: 1,
      summary: {
        token_used: 1200,
        cache_read_tokens: 300,
        cache_creation_tokens: 40,
        quota: 500000,
      },
    })
    renderReport()

    expect(await screen.findByText('alice')).toBeVisible()
    expect(screen.getByText('gpt-4o')).toBeVisible()
    expect(
      screen.getByRole('group', { name: 'Total Tokens' })
    ).toHaveTextContent('1,200')
    expect(screen.getByRole('group', { name: 'Cache Read' })).toHaveTextContent(
      '300'
    )
    expect(
      screen.getByRole('group', { name: 'Cache Write' })
    ).toHaveTextContent('40')
    expect(
      screen.getByRole('group', { name: 'Historical recorded fees' })
    ).toHaveTextContent('$1')
    expect(screen.getByText('Filtered totals')).toBeVisible()
  })

  it('clears previous rows while a different filter is loading, so totals never mix filters', async () => {
    let releaseSecond: (() => void) | undefined
    reportResponses.push({
      items: [
        { user_id: 1, username: 'alice', model_name: 'gpt-4o', quota: 1 },
      ],
      total: 1,
      summary: { quota: 1 },
    })
    renderReport()

    expect(await screen.findByText('alice')).toBeVisible()

    vi.mocked(api.get).mockImplementation(async (url: string) => {
      if (url.startsWith(`${OPTIONS_URL}?`)) {
        return { data: { success: true, data: [] } }
      }
      await new Promise<void>((resolve) => {
        releaseSecond = resolve
      })
      return {
        data: {
          success: true,
          data: {
            items: [{ user_id: 2, username: 'bob', model_name: 'o3' }],
            total: 1,
            summary: { quota: 2 },
          },
        },
      }
    })

    const username = screen.getByLabelText('Username')
    await userEvent.type(username, 'bob')
    await userEvent.click(screen.getByRole('button', { name: 'Apply Filters' }))

    // While the new filter is in flight, the previous filter's rows and totals
    // must be gone rather than relabelled as the new result. The summary stays
    // as placeholders, and the table shows a loading skeleton.
    await waitFor(() =>
      expect(screen.queryByText('alice')).not.toBeInTheDocument()
    )
    for (const group of screen.getAllByRole('group')) {
      expect(group).toHaveAttribute('aria-busy', 'true')
    }
    expect(screen.queryByText('1,200')).not.toBeInTheDocument()
    expect(screen.queryByText('$1')).not.toBeInTheDocument()

    releaseSecond?.()
    expect(await screen.findByText('bob')).toBeVisible()
  })

  it('requests page 1 again after applying filters from a later page', async () => {
    reportResponses.push({
      items: [
        { user_id: 1, username: 'alice', model_name: 'gpt-4o', quota: 1 },
      ],
      total: 45,
      summary: { quota: 1 },
    })
    reportResponses.push({
      items: [
        { user_id: 1, username: 'alice', model_name: 'gpt-4o', quota: 1 },
      ],
      total: 45,
      summary: { quota: 1 },
    })
    renderReport()

    await screen.findByText('alice')
    await userEvent.click(
      screen.getByRole('button', { name: 'Go to next page' })
    )
    await waitFor(() => expect(requestedUrls().at(-1)).toContain('p=2'))

    reportResponses.push({
      items: [{ user_id: 2, username: 'bob', model_name: 'o3', quota: 2 }],
      total: 1,
      summary: { quota: 2 },
    })
    await userEvent.type(screen.getByLabelText('Username'), 'bob')
    await userEvent.click(screen.getByRole('button', { name: 'Apply Filters' }))

    await waitFor(() => {
      const last = requestedUrls().at(-1) ?? ''
      expect(last).toContain('username=bob')
      expect(last).toContain('p=1')
    })
  })

  it('renders Usage-Logs-aligned cells including #ID, merged cache deltas, share %, and Details trigger', async () => {
    reportResponses.push({
      items: [
        {
          user_id: 7,
          username: 'alice',
          model_name: 'gpt-4o',
          token_used: 1200,
          cache_read_tokens: 300,
          cache_creation_tokens: 40,
          quota: 500000,
        },
        {
          user_id: 8,
          username: 'bob',
          model_name: 'claude-sonnet-4-5',
          token_used: 500,
          cache_read_tokens: 0,
          cache_creation_tokens: 0,
          quota: 250000,
        },
      ],
      total: 2,
      summary: {
        token_used: 1700,
        cache_read_tokens: 300,
        cache_creation_tokens: 40,
        quota: 750000,
      },
    })

    renderReport()

    expect(await screen.findByText('#7')).toBeVisible()
    const table = screen.getByRole('table')
    expect(within(table).getByText('#8')).toBeVisible()
    expect(within(table).getByText('↓300')).toBeVisible()
    expect(within(table).getByText('↑40')).toBeVisible()
    expect(within(table).getByText('—')).toBeVisible()
    expect(within(table).getByText('$1')).toBeVisible()
    expect(within(table).getByText('$0.5')).toBeVisible()
    expect(within(table).getByText('(66.7%)')).toBeVisible()
    expect(
      within(table).getAllByRole('button', { name: 'Details' })
    ).toHaveLength(2)
  })

  it('opens UserUsageDetailDialog with parallel fetches, extra groups, model breakdown, and recent logs', async () => {
    reportResponses.push({
      items: [
        {
          user_id: 7,
          username: 'alice',
          model_name: 'gpt-4o',
          token_used: 1200,
          cache_read_tokens: 300,
          cache_creation_tokens: 40,
          quota: 500000,
        },
      ],
      total: 1,
      summary: {
        token_used: 1200,
        cache_read_tokens: 300,
        cache_creation_tokens: 40,
        quota: 500000,
      },
    })

    userDetailResponder = async (url) => {
      expect(url).toBe('/api/user/7')
      return {
        data: {
          success: true,
          data: {
            id: 7,
            username: 'alice',
            display_name: 'Alice Chen',
            role: 1,
            status: 1,
            group: 'vip',
            extra_groups: ['claude-private', 'openai-vip'],
            quota: 2500000,
            used_quota: 1000000,
            request_count: 42,
            email: 'alice@example.com',
          },
        },
      }
    }

    userBreakdownResponder = async () => ({
      data: {
        success: true,
        data: {
          items: [
            {
              user_id: 7,
              username: 'alice',
              model_name: 'gpt-4o',
              token_used: 1200,
              cache_read_tokens: 300,
              cache_creation_tokens: 40,
              quota: 500000,
            },
            {
              user_id: 7,
              username: 'alice',
              model_name: 'o3',
              token_used: 400,
              cache_read_tokens: 0,
              cache_creation_tokens: 0,
              quota: 250000,
            },
          ],
          total: 2,
          summary: {
            token_used: 1600,
            cache_read_tokens: 300,
            cache_creation_tokens: 40,
            quota: 750000,
          },
        },
      },
    })

    userLogsResponder = async () => ({
      data: {
        success: true,
        data: {
          items: [
            {
              id: 901,
              user_id: 7,
              created_at: 1735689600,
              type: 2,
              content: 'ok',
              username: 'alice',
              token_name: 'alice-auto',
              model_name: 'gpt-4o',
              quota: 2500,
              prompt_tokens: 18,
              completion_tokens: 24,
              use_time: 1.2,
              is_stream: true,
              channel: 3,
              token_id: 1,
              group: 'vip',
              ip: '',
              other: '',
              request_id: '',
              upstream_request_id: '',
            },
          ],
          total: 1,
        },
      },
    })

    renderReport()

    await userEvent.click(
      await screen.findByRole('button', { name: 'View details for alice' })
    )

    expect(await screen.findByText('Alice Chen')).toBeVisible()
    expect(screen.getByText('claude-private')).toBeVisible()
    expect(screen.getByText('openai-vip')).toBeVisible()
    expect(screen.getByText('Selected')).toBeVisible()
    expect(screen.getByText('alice-auto')).toBeVisible()
    expect(screen.getByText('42')).toBeVisible()

    const urls = allRequestedUrls()
    expect(urls).toContain('/api/user/7')
    expect(
      urls.some(
        (u) => u.includes('/api/data/user-models?') && u.includes('user_id=7')
      )
    ).toBe(true)
    expect(
      urls.some(
        (u) => u.startsWith('/api/log?') && u.includes('username=alice')
      )
    ).toBe(true)
  })

  it('shows unavailable account notice when GET /api/user/:id fails while keeping breakdown and logs', async () => {
    reportResponses.push({
      items: [
        {
          user_id: 7,
          username: 'ghost',
          model_name: 'gpt-4o',
          token_used: 800,
          cache_read_tokens: 0,
          cache_creation_tokens: 0,
          quota: 100000,
        },
      ],
      total: 1,
      summary: { token_used: 800, quota: 100000 },
    })

    userDetailResponder = async () => {
      throw new Error('user not found')
    }
    userBreakdownResponder = async () => ({
      data: {
        success: true,
        data: {
          items: [
            {
              user_id: 7,
              username: 'ghost',
              model_name: 'gpt-4o',
              token_used: 800,
              cache_read_tokens: 0,
              cache_creation_tokens: 0,
              quota: 100000,
            },
          ],
          total: 1,
          summary: { token_used: 800, quota: 100000 },
        },
      },
    })
    userLogsResponder = async () => ({
      data: { success: true, data: { items: [], total: 0 } },
    })

    renderReport()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Details' })
    )

    expect(
      await screen.findByText(
        'Account details are unavailable (the user may have been deleted).'
      )
    ).toBeVisible()
    expect(screen.getByText('Selected')).toBeVisible()
  })

  it('supports Filter by this user, View Usage Logs, and Manage User actions from the detail dialog', async () => {
    const onOpenUsageLogs = vi.fn()
    const onOpenUserManage = vi.fn()

    reportResponses.push({
      items: [
        {
          user_id: 7,
          username: 'alice',
          model_name: 'gpt-4o',
          token_used: 1200,
          quota: 500000,
        },
      ],
      total: 1,
      summary: { token_used: 1200, quota: 500000 },
    })
    reportResponses.push({
      items: [
        {
          user_id: 7,
          username: 'alice',
          model_name: 'gpt-4o',
          token_used: 1200,
          quota: 500000,
        },
      ],
      total: 1,
      summary: { token_used: 1200, quota: 500000 },
    })

    userDetailResponder = async () => ({
      data: {
        success: true,
        data: {
          id: 7,
          username: 'alice',
          display_name: 'alice',
          role: 1,
          status: 1,
          group: 'default',
          quota: 1000,
          used_quota: 500,
          request_count: 5,
        },
      },
    })
    userBreakdownResponder = async () => ({
      data: {
        success: true,
        data: {
          items: [
            {
              user_id: 7,
              username: 'alice',
              model_name: 'gpt-4o',
              token_used: 1200,
              quota: 500000,
            },
          ],
          total: 1,
          summary: { token_used: 1200, quota: 500000 },
        },
      },
    })
    userLogsResponder = async () => ({
      data: { success: true, data: { items: [], total: 0 } },
    })

    renderReport(true, { onOpenUsageLogs, onOpenUserManage })

    await userEvent.click(
      await screen.findByRole('button', { name: 'Details' })
    )
    await userEvent.click(
      await screen.findByRole('button', { name: 'Filter by this user' })
    )

    await waitFor(() => {
      const last = requestedUrls().at(-1) ?? ''
      expect(last).toContain('username=alice')
      expect(last).toContain('p=1')
    })
    expect(screen.getByLabelText('Username')).toHaveValue('alice')

    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    const viewLogsButtons = await screen.findAllByRole('button', {
      name: 'View Usage Logs',
    })
    const footerViewLogsButton = viewLogsButtons.at(-1)
    if (!footerViewLogsButton) {
      throw new Error('Expected footer View Usage Logs button')
    }
    await userEvent.click(footerViewLogsButton)
    expect(onOpenUsageLogs).toHaveBeenCalledTimes(1)
    expect(onOpenUsageLogs.mock.calls[0]?.[0]).toEqual({
      username: 'alice',
      start: expect.any(Number),
      end: expect.any(Number),
    })

    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Manage User' })
    )
    expect(onOpenUserManage).toHaveBeenCalledWith('alice')
  })
})
