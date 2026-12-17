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
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table'
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { TooltipProvider } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import { useAuthStore } from '@/stores/auth-store'

import type { User } from '../../types'
import { useUsersColumns } from '../users-columns'
import { UsersMutateDrawer } from '../users-mutate-drawer'
import { UsersProvider } from '../users-provider'

const clients: QueryClient[] = []

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 2,
    username: 'managed-user',
    display_name: 'Managed user',
    role: 1,
    status: 1,
    quota: 0,
    used_quota: 0,
    request_count: 0,
    group: 'default',
    extra_groups: [],
    ...overrides,
  }
}

function renderMutateDrawer(user: User) {
  useAuthStore.getState().auth.setUser({ id: 1, username: 'root', role: 100 })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/authz/catalog') {
      return { data: { success: true, data: { resources: [], roles: [] } } }
    }
    if (url === '/api/group/') {
      return {
        data: {
          success: true,
          data: ['default', 'vip', 'private-claude', 'private-openai'],
        },
      }
    }
    return { data: { success: true, data: user } }
  })
  const put = vi
    .spyOn(api, 'put')
    .mockResolvedValue({ data: { success: true } })
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  clients.push(client)
  render(
    <QueryClientProvider client={client}>
      <UsersProvider>
        <UsersMutateDrawer
          open
          onOpenChange={() => undefined}
          currentRow={user}
        />
      </UsersProvider>
    </QueryClientProvider>
  )
  return { put }
}

function UsersColumnsHarness({ users }: { users: User[] }) {
  const columns = useUsersColumns()
  const table = useReactTable({
    data: users,
    columns,
    getCoreRowModel: getCoreRowModel(),
  })

  return (
    <TooltipProvider>
      <table>
        <thead>
          {table.getHeaderGroups().map((headerGroup) => (
            <tr key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <th key={header.id}>
                  {header.isPlaceholder
                    ? null
                    : flexRender(
                        header.column.columnDef.header,
                        header.getContext()
                      )}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((row) => (
            <tr key={row.id}>
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </TooltipProvider>
  )
}

afterEach(() => {
  cleanup()
  clients.splice(0).forEach((client) => client.clear())
  vi.restoreAllMocks()
  useAuthStore.getState().auth.reset()
})

describe('UsersMutateDrawer other usable groups', () => {
  it('loads extra_groups, excludes the primary group, and omits extra_groups when unchanged', async () => {
    const user = userEvent.setup()
    const { put } = renderMutateDrawer(
      makeUser({ group: 'default', extra_groups: ['private-claude'] })
    )

    const extraInput = await screen.findByLabelText('Other usable groups')
    await waitFor(() => {
      expect(screen.getByText('private-claude')).toBeInTheDocument()
    })

    await user.click(extraInput)
    expect(
      screen.queryByRole('option', { name: 'default' })
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: 'private-openai' })
    ).toBeInTheDocument()

    const displayName = screen.getByDisplayValue('Managed user')
    await user.clear(displayName)
    await user.type(displayName, 'Updated name')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
    expect(put.mock.calls[0][1]).not.toHaveProperty('extra_groups')
  })

  it('sends sorted updated extra_groups and sends [] when cleared', async () => {
    const user = userEvent.setup()
    const { put } = renderMutateDrawer(
      makeUser({ group: 'default', extra_groups: ['private-claude'] })
    )

    const extraInput = await screen.findByLabelText('Other usable groups')
    await waitFor(() => {
      expect(screen.getByText('private-claude')).toBeInTheDocument()
    })

    await user.click(extraInput)
    await user.click(await screen.findByRole('option', { name: 'vip' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/user/',
        expect.objectContaining({
          id: 2,
          extra_groups: ['private-claude', 'vip'],
        }),
        {}
      )
    )

    put.mockClear()
    await user.click(extraInput)
    await user.keyboard('{Escape}{Backspace}{Backspace}')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/user/',
        expect.objectContaining({
          id: 2,
          extra_groups: [],
        }),
        {}
      )
    )
  })

  it('removes a matching extra group when primary group is changed to it', async () => {
    const user = userEvent.setup()
    const { put } = renderMutateDrawer(
      makeUser({ group: 'default', extra_groups: ['private-claude', 'vip'] })
    )

    await waitFor(() => {
      expect(screen.getByText('private-claude')).toBeInTheDocument()
    })

    const primaryGroupInput = screen.getByPlaceholderText('Select a group')
    await user.click(primaryGroupInput)
    await user.click(await screen.findByRole('option', { name: 'vip' }))

    await user.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(put).toHaveBeenCalledWith(
        '/api/user/',
        expect.objectContaining({
          id: 2,
          group: 'vip',
          extra_groups: ['private-claude'],
        }),
        {}
      )
    )
  })
})

describe('UsersTable Other groups column', () => {
  it('renders deduplicated extra group badges and shows dash when empty', () => {
    const users = [
      makeUser({
        id: 10,
        username: 'has-extra',
        group: 'default',
        extra_groups: ['default', 'private-claude', 'vip'],
      }),
      makeUser({
        id: 11,
        username: 'no-extra',
        group: 'default',
        extra_groups: [],
      }),
    ]
    const client = new QueryClient()
    clients.push(client)
    render(
      <QueryClientProvider client={client}>
        <UsersProvider>
          <UsersColumnsHarness users={users} />
        </UsersProvider>
      </QueryClientProvider>
    )

    const headers = screen.getAllByRole('columnheader')
    const otherGroupsColIdx = headers.findIndex(
      (header) => header.textContent === 'Other groups'
    )
    expect(otherGroupsColIdx).toBeGreaterThan(-1)

    const rows = screen.getAllByRole('row')
    const firstRow = rows[1]
    const secondRow = rows[2]

    expect(within(firstRow).getByText('private-claude')).toBeInTheDocument()
    expect(within(firstRow).getByText('vip')).toBeInTheDocument()
    expect(within(firstRow).getAllByText('default')).toHaveLength(1)
    const secondRowCells = within(secondRow).getAllByRole('cell')
    expect(
      within(secondRowCells[otherGroupsColIdx]).getByText('-')
    ).toBeInTheDocument()
  })
})
