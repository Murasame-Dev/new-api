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
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { ProfileHeader } from '../components/profile-header'
import type { UserProfile } from '../types'

function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    id: 1,
    username: 'alice',
    display_name: 'Alice',
    role: 1,
    group: 'default',
    extra_groups: [],
    quota: 1000000,
    used_quota: 0,
    request_count: 0,
    status: 1,
    aff_count: 0,
    aff_quota: 0,
    aff_history_quota: 0,
    created_time: 0,
    ...overrides,
  }
}

afterEach(() => {
  cleanup()
})

describe('ProfileHeader other groups display', () => {
  it('hides the Other groups row when extra_groups is empty or only repeats primary group', () => {
    const { rerender } = render(
      <ProfileHeader profile={makeProfile()} loading={false} />
    )
    expect(screen.queryByText(/Other groups/)).not.toBeInTheDocument()

    rerender(
      <ProfileHeader
        profile={makeProfile({ extra_groups: ['default', ' '] })}
        loading={false}
      />
    )
    expect(screen.queryByText(/Other groups/)).not.toBeInTheDocument()
  })

  it('renders unique extra_groups badges excluding the primary group', () => {
    render(
      <ProfileHeader
        profile={makeProfile({
          group: 'default',
          extra_groups: ['default', 'private-claude', 'vip', 'private-claude'],
        })}
        loading={false}
      />
    )

    expect(screen.getByText(/Other groups/)).toBeInTheDocument()
    expect(screen.getByText('private-claude')).toBeInTheDocument()
    expect(screen.getByText('vip')).toBeInTheDocument()
  })
})
