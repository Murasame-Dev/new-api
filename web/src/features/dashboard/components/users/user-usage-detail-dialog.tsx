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
import { useQuery } from '@tanstack/react-query'
import {
  AlertCircle,
  ExternalLink,
  Filter,
  Layers,
  RefreshCw,
  ScrollText,
  UserCog,
} from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { GroupBadge } from '@/components/group-badge'
import { StatusBadge, type StatusBadgeProps } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { getAllLogs } from '@/features/usage-logs/api'
import { ModelBadge } from '@/features/usage-logs/components/model-badge'
import type { UsageLog } from '@/features/usage-logs/data/schema'
import { parseLogOther } from '@/features/usage-logs/lib/format'
import { getLogTypeConfig } from '@/features/usage-logs/lib/utils'
import { getUser } from '@/features/users/api'
import {
  isUserDeleted,
  USER_ROLES,
  USER_STATUS,
  USER_STATUSES,
} from '@/features/users/constants'
import type { User } from '@/features/users/types'
import { toIntlLocale } from '@/i18n/languages'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatQuotaWithCurrency } from '@/lib/currency'
import {
  formatCompactNumber,
  formatNumber,
  formatTimestampToDate,
  formatUseTime,
} from '@/lib/format'
import {
  isServerErrorCancelled,
  requireServerSuccess,
} from '@/lib/server-error-message'
import { cn } from '@/lib/utils'

import { getUserModelUsage } from '../../api'
import { buildUserModelUsageSearch } from '../../lib/user-model-usage'
import type { UserModelUsageItem } from '../../types'

export interface UserUsageDetailTarget {
  userId: number
  username: string
  focusedModel?: string
}

interface UserUsageDetailDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  target: UserUsageDetailTarget | null
  start: number
  end: number
  onFilterByUser?: (username: string) => void
  onOpenUsageLogs?: (params: {
    username: string
    model?: string
    start: number
    end: number
  }) => void
  onOpenUserManage?: (username: string) => void
}

function getEffectiveUserStatus(user: User): number {
  return isUserDeleted(user) ? USER_STATUS.DELETED : user.status
}

function SummaryStatTile(props: {
  label: string
  value: string
  sublabel?: string
  isLoading?: boolean
}) {
  return (
    <div className='bg-muted/25 rounded-lg border px-3 py-2.5'>
      <div className='text-muted-foreground truncate text-xs'>
        {props.label}
      </div>
      {props.isLoading ? (
        <Skeleton className='mt-1.5 h-5 w-20' />
      ) : (
        <div className='mt-1 truncate text-sm font-semibold tabular-nums'>
          {props.value}
        </div>
      )}
      {props.sublabel && !props.isLoading && (
        <div className='text-muted-foreground mt-0.5 truncate text-[11px] tabular-nums'>
          {props.sublabel}
        </div>
      )}
    </div>
  )
}

function CacheDeltaBadges(props: {
  readTokens: number
  writeTokens: number
  locale: string
}) {
  const { t } = useTranslation()
  if (props.readTokens <= 0 && props.writeTokens <= 0) {
    return <span className='text-muted-foreground'>—</span>
  }

  return (
    <div className='flex flex-wrap items-center gap-1'>
      {props.readTokens > 0 && (
        <Badge
          variant='outline'
          title={`${t('Cache Read')}: ${formatNumber(props.readTokens, props.locale)}`}
          className='border-info/30 bg-info/10 text-info h-5 px-1.5 text-[11px] font-medium tabular-nums shadow-none'
        >
          ↓{formatCompactNumber(props.readTokens, props.locale)}
        </Badge>
      )}
      {props.writeTokens > 0 && (
        <Badge
          variant='outline'
          title={`${t('Cache Write')}: ${formatNumber(props.writeTokens, props.locale)}`}
          className='border-warning/30 bg-warning/10 text-warning h-5 px-1.5 text-[11px] font-medium tabular-nums shadow-none'
        >
          ↑{formatCompactNumber(props.writeTokens, props.locale)}
        </Badge>
      )}
    </div>
  )
}

function computeSharePercent(params: {
  item: UserModelUsageItem
  totalQuota: number
  totalTokens: number
}): number {
  let ratio = 0
  if (params.totalQuota > 0) {
    ratio = (params.item.quota ?? 0) / params.totalQuota
  } else if (params.totalTokens > 0) {
    ratio = (params.item.token_used ?? 0) / params.totalTokens
  }
  return Math.max(0, Math.min(100, ratio * 100))
}

function ModelBreakdownRow(props: {
  item: UserModelUsageItem
  isFocused: boolean
  totalQuota: number
  totalTokens: number
  locale: string
}) {
  const { t } = useTranslation()
  const sharePercent = computeSharePercent({
    item: props.item,
    totalQuota: props.totalQuota,
    totalTokens: props.totalTokens,
  })

  return (
    <tr
      className={cn(
        'border-b transition-colors last:border-b-0',
        props.isFocused ? 'bg-primary/5' : 'hover:bg-muted/30'
      )}
    >
      <td className='px-3 py-2 align-middle'>
        <div className='flex flex-wrap items-center gap-1.5'>
          <ModelBadge modelName={props.item.model_name || t('Unknown')} />
          {props.isFocused && (
            <StatusBadge
              label={t('Selected')}
              variant='info'
              size='sm'
              copyable={false}
            />
          )}
        </div>
      </td>
      <td className='px-3 py-2 align-middle tabular-nums'>
        <div className='flex flex-col gap-1'>
          <div className='flex items-center justify-between gap-2 text-[13px]'>
            <span className='font-medium'>
              {formatNumber(props.item.token_used ?? 0, props.locale)}
            </span>
            <span className='text-muted-foreground text-[11px]'>
              {sharePercent.toFixed(1)}%
            </span>
          </div>
          <div className='bg-muted h-1.5 w-full overflow-hidden rounded-full'>
            <div
              className={cn(
                'h-full rounded-full transition-all',
                props.isFocused ? 'bg-primary' : 'bg-chart-1/80'
              )}
              style={{ width: `${Math.max(sharePercent, 2)}%` }}
            />
          </div>
        </div>
      </td>
      <td className='px-3 py-2 align-middle'>
        <CacheDeltaBadges
          readTokens={props.item.cache_read_tokens ?? 0}
          writeTokens={props.item.cache_creation_tokens ?? 0}
          locale={props.locale}
        />
      </td>
      <td className='px-3 py-2 text-right align-middle'>
        <StatusBadge
          copyable={false}
          size='sm'
          className='border-border/70 bg-muted/40 text-foreground rounded-md border px-2 py-0.5 font-mono text-[12px] font-medium tabular-nums'
          label={formatQuotaWithCurrency(props.item.quota ?? 0, {
            digitsLarge: 4,
            digitsSmall: 6,
            abbreviate: false,
            locale: props.locale,
          })}
        />
      </td>
    </tr>
  )
}

function RecentLogRow(props: { log: UsageLog; locale: string }) {
  const { t } = useTranslation()
  const other = parseLogOther(props.log.other ?? '')
  const typeConfig = getLogTypeConfig(props.log.type, other)
  const totalTokens =
    (props.log.prompt_tokens ?? 0) + (props.log.completion_tokens ?? 0)

  return (
    <tr className='hover:bg-muted/30 border-b transition-colors last:border-b-0'>
      <td className='px-3 py-2 align-middle whitespace-nowrap'>
        <div className='flex flex-col gap-0.5'>
          <span className='text-[12px] tabular-nums'>
            {formatTimestampToDate(props.log.created_at)}
          </span>
          <StatusBadge
            label={t(typeConfig.label)}
            variant={typeConfig.color as StatusBadgeProps['variant']}
            type='text'
            size='sm'
            copyable={false}
            className='text-[11px]'
          />
        </div>
      </td>
      <td className='px-3 py-2 align-middle'>
        <div className='flex flex-col gap-1'>
          <ModelBadge modelName={props.log.model_name || '-'} />
          {(props.log.token_name ||
            props.log.channel > 0 ||
            props.log.group) && (
            <div className='text-muted-foreground flex flex-wrap items-center gap-1.5 text-[11px]'>
              {props.log.channel > 0 && (
                <span className='tabular-nums'>#{props.log.channel}</span>
              )}
              {props.log.group && (
                <span className='max-w-[100px] truncate'>
                  {props.log.group}
                </span>
              )}
              {props.log.token_name && (
                <span className='max-w-[140px] truncate'>
                  {props.log.token_name}
                </span>
              )}
            </div>
          )}
        </div>
      </td>
      <td className='px-3 py-2 align-middle whitespace-nowrap tabular-nums'>
        <div className='flex flex-col gap-0.5 text-[12px]'>
          <span>
            {formatNumber(props.log.prompt_tokens, props.locale)} /{' '}
            {formatNumber(props.log.completion_tokens, props.locale)}
          </span>
          <span className='text-muted-foreground text-[11px]'>
            {props.log.is_stream ? t('Stream') : t('Non-stream')} ·{' '}
            {formatCompactNumber(totalTokens, props.locale)}
          </span>
        </div>
      </td>
      <td className='px-3 py-2 text-right align-middle whitespace-nowrap'>
        <div className='flex flex-col items-end gap-0.5'>
          <StatusBadge
            copyable={false}
            size='sm'
            className='border-border/70 bg-muted/40 text-foreground rounded-md border px-2 py-0.5 font-mono text-[12px] font-medium tabular-nums'
            label={formatQuotaWithCurrency(props.log.quota, {
              digitsLarge: 4,
              digitsSmall: 6,
              abbreviate: false,
              locale: props.locale,
            })}
          />
          {props.log.use_time > 0 && (
            <span className='text-muted-foreground text-[11px] tabular-nums'>
              {formatUseTime(props.log.use_time)}
            </span>
          )}
        </div>
      </td>
    </tr>
  )
}

export function UserUsageDetailDialog(props: UserUsageDetailDialogProps) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)

  const target = props.target
  const userId = target?.userId ?? 0
  const username = target?.username ?? ''
  const hasValidUserId = userId > 0
  const hasUsername = username.trim().length > 0

  const userQuery = useQuery({
    queryKey: ['dashboard-user-detail', userId],
    meta: { errorToast: false },
    queryFn: async () => {
      const res = await getUser(userId)
      if (!res.success || !res.data) {
        throw new Error(res.message || 'Failed to load user')
      }
      return res.data
    },
    enabled: props.open && hasValidUserId,
    retry: false,
  })

  const breakdownQuery = useQuery({
    queryKey: [
      'dashboard-user-model-breakdown',
      userId,
      username,
      props.start,
      props.end,
    ],
    meta: { errorToast: false },
    queryFn: async ({ signal }) => {
      const search = buildUserModelUsageSearch({
        start: props.start,
        end: props.end,
        userId: hasValidUserId ? userId : undefined,
        username: hasValidUserId ? undefined : username,
        page: 1,
        pageSize: 50,
      })
      const result = requireServerSuccess(
        await getUserModelUsage(search, signal)
      )
      return {
        items: result.data?.items ?? [],
        total: result.data?.total ?? 0,
        summary: result.data?.summary,
      }
    },
    enabled: props.open && (hasValidUserId || hasUsername),
  })

  const logsQuery = useQuery({
    queryKey: ['dashboard-user-recent-logs', username, props.start, props.end],
    meta: { errorToast: false },
    queryFn: async () => {
      const res = await getAllLogs({
        username: username.trim(),
        start_timestamp: props.start,
        end_timestamp: props.end,
        p: 1,
        page_size: 5,
      })
      if (!res.success) {
        throw new Error(res.message || 'Failed to load usage logs')
      }
      return (res.data?.items ?? []) as UsageLog[]
    },
    enabled: props.open && hasUsername,
  })

  const breakdownFailed =
    breakdownQuery.isError && !isServerErrorCancelled(breakdownQuery.error)
  const logsFailed =
    logsQuery.isError && !isServerErrorCancelled(logsQuery.error)

  const user = userQuery.data
  const displayUsername = user?.username || username || t('Unknown')
  const displayName = user?.display_name || displayUsername
  const avatarKey = hasValidUserId ? userId : displayUsername
  const avatarStyle = getUserAvatarStyle(avatarKey)
  const avatarFallback = getUserAvatarFallback(displayUsername)

  const breakdownItems = useMemo(
    () => breakdownQuery.data?.items ?? [],
    [breakdownQuery.data?.items]
  )
  const breakdownSummary = breakdownQuery.data?.summary
  const breakdownTotalQuota = useMemo(() => {
    if (breakdownSummary?.quota != null) return breakdownSummary.quota
    return breakdownItems.reduce((sum, item) => sum + (item.quota ?? 0), 0)
  }, [breakdownItems, breakdownSummary])
  const breakdownTotalTokens = useMemo(() => {
    if (breakdownSummary?.token_used != null) return breakdownSummary.token_used
    return breakdownItems.reduce((sum, item) => sum + (item.token_used ?? 0), 0)
  }, [breakdownItems, breakdownSummary])

  const recentLogs = logsQuery.data ?? []

  const roleConfig = user
    ? (USER_ROLES[user.role as keyof typeof USER_ROLES] ?? null)
    : null
  const statusConfig = user
    ? (USER_STATUSES[
        getEffectiveUserStatus(user) as keyof typeof USER_STATUSES
      ] ?? null)
    : null

  const extraGroups = useMemo(() => {
    if (!user?.extra_groups || !Array.isArray(user.extra_groups)) return []
    const seen = new Set<string>()
    const result: string[] = []
    for (const raw of user.extra_groups) {
      const g = raw.trim()
      if (!g || g === user.group || seen.has(g)) continue
      seen.add(g)
      result.push(g)
    }
    return result
  }, [user])

  const currencyDisplayOptions = useMemo(
    () => ({
      digitsLarge: 2,
      digitsSmall: 4,
      abbreviate: false,
      locale,
    }),
    [locale]
  )

  const showUnavailableUserNotice =
    !hasValidUserId || userQuery.isError || (userQuery.isFetched && !user)

  return (
    <Dialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      contentClassName='sm:max-w-3xl'
      bodyClassName='space-y-4'
      title={
        <div className='flex flex-wrap items-center gap-2.5'>
          <Avatar className='size-7 shrink-0'>
            <AvatarFallback
              style={{
                backgroundColor: avatarStyle.backgroundColor,
                color: avatarStyle.color,
              }}
              className='text-xs font-medium'
            >
              {avatarFallback}
            </AvatarFallback>
          </Avatar>
          <span className='truncate'>{displayName}</span>
          {user?.display_name && user.display_name !== displayUsername && (
            <span className='text-muted-foreground text-xs font-normal'>
              @{displayUsername}
            </span>
          )}
          {hasValidUserId && (
            <StatusBadge
              label={`#${userId}`}
              copyText={String(userId)}
              variant='neutral'
              size='sm'
            />
          )}
          {roleConfig && (
            <StatusBadge
              label={t(roleConfig.labelKey)}
              icon={roleConfig.icon}
              variant='info'
              size='sm'
              copyable={false}
            />
          )}
          {statusConfig && (
            <StatusBadge
              label={t(statusConfig.labelKey)}
              variant={statusConfig.variant}
              size='sm'
              copyable={false}
            />
          )}
        </div>
      }
      description={
        <div className='flex flex-wrap items-center gap-2 pt-0.5 text-xs'>
          <span className='tabular-nums'>
            {formatTimestampToDate(props.start)} —{' '}
            {formatTimestampToDate(props.end)}
          </span>
          {target?.focusedModel && (
            <StatusBadge
              label={target.focusedModel}
              variant='purple'
              size='sm'
              copyable={false}
            />
          )}
        </div>
      }
      footer={
        <div className='flex w-full flex-wrap items-center justify-between gap-2'>
          <div className='flex flex-wrap items-center gap-2'>
            {props.onFilterByUser && hasUsername && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => {
                  props.onFilterByUser?.(username)
                  props.onOpenChange(false)
                }}
              >
                <Filter className='mr-1.5 size-3.5' />
                {t('Filter by this user')}
              </Button>
            )}
            {props.onOpenUsageLogs && hasUsername && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => {
                  props.onOpenUsageLogs?.({
                    username: username.trim(),
                    start: props.start,
                    end: props.end,
                  })
                  props.onOpenChange(false)
                }}
              >
                <ScrollText className='mr-1.5 size-3.5' />
                {t('View Usage Logs')}
              </Button>
            )}
          </div>
          {props.onOpenUserManage && hasUsername && (
            <Button
              type='button'
              size='sm'
              onClick={() => {
                props.onOpenUserManage?.(username)
                props.onOpenChange(false)
              }}
            >
              <UserCog className='mr-1.5 size-3.5' />
              {t('Manage User')}
            </Button>
          )}
        </div>
      }
    >
      {/* Account profile strip */}
      {showUnavailableUserNotice && (
        <div className='border-warning/30 bg-warning/5 text-muted-foreground flex items-center gap-2 rounded-lg border px-3 py-2 text-xs'>
          <AlertCircle className='text-warning size-4 shrink-0' />
          <span>
            {t(
              'Account details are unavailable (the user may have been deleted).'
            )}
          </span>
        </div>
      )}
      {!showUnavailableUserNotice && userQuery.isLoading && (
        <div className='flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2.5'>
          <Skeleton className='h-5 w-24' />
          <Skeleton className='h-5 w-32' />
          <Skeleton className='h-4 w-44' />
        </div>
      )}
      {!showUnavailableUserNotice && !userQuery.isLoading && user && (
        <div className='bg-muted/20 space-y-2 rounded-lg border px-3 py-2.5 text-xs'>
          <div className='flex flex-wrap items-center gap-1.5'>
            <span className='text-muted-foreground'>{t('User Group')}:</span>
            <GroupBadge group={user.group} />
            {extraGroups.length > 0 && (
              <>
                <span className='text-muted-foreground ml-1.5'>
                  {t('Other groups')}:
                </span>
                {extraGroups.map((groupName) => (
                  <GroupBadge key={groupName} group={groupName} />
                ))}
              </>
            )}
          </div>
          <div className='text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1'>
            {user.email && (
              <span>
                {t('Email')}:{' '}
                <span className='text-foreground font-medium'>
                  {user.email}
                </span>
              </span>
            )}
            {user.created_at != null && user.created_at > 0 && (
              <span>
                {t('Created')}:{' '}
                <span className='text-foreground tabular-nums'>
                  {formatTimestampToDate(user.created_at)}
                </span>
              </span>
            )}
            {user.last_login_at != null && user.last_login_at > 0 && (
              <span>
                {t('Last Login')}:{' '}
                <span className='text-foreground tabular-nums'>
                  {formatTimestampToDate(user.last_login_at)}
                </span>
              </span>
            )}
            {user.remark && (
              <span className='max-w-full truncate'>
                {t('Remark')}:{' '}
                <span className='text-foreground'>{user.remark}</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* 4-Tile KPI Strip */}
      <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
        <SummaryStatTile
          label={t('Balance')}
          value={
            user
              ? formatQuotaWithCurrency(user.quota, currencyDisplayOptions)
              : '—'
          }
          isLoading={hasValidUserId && userQuery.isLoading}
        />
        <SummaryStatTile
          label={t('Used Quota')}
          value={
            user
              ? formatQuotaWithCurrency(user.used_quota, currencyDisplayOptions)
              : '—'
          }
          isLoading={hasValidUserId && userQuery.isLoading}
        />
        <SummaryStatTile
          label={t('Request Count')}
          value={user ? formatNumber(user.request_count, locale) : '—'}
          isLoading={hasValidUserId && userQuery.isLoading}
        />
        <SummaryStatTile
          label={t('Selected range fees')}
          value={formatQuotaWithCurrency(breakdownTotalQuota, {
            digitsLarge: 4,
            digitsSmall: 6,
            abbreviate: false,
            locale,
          })}
          sublabel={`${formatCompactNumber(breakdownTotalTokens, locale)} ${t('Total Tokens')}`}
          isLoading={breakdownQuery.isLoading}
        />
      </div>

      {/* Section 1: Model Breakdown */}
      <section className='space-y-2'>
        <div className='flex items-center justify-between gap-2'>
          <div className='flex items-center gap-1.5 text-sm font-semibold'>
            <Layers className='text-muted-foreground size-4' />
            <span>{t('Model breakdown in selected range')}</span>
            {breakdownItems.length > 0 && (
              <Badge variant='secondary' className='h-5 px-1.5 text-[11px]'>
                {breakdownItems.length}
              </Badge>
            )}
          </div>
          {breakdownFailed && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-7 text-xs'
              onClick={() => void breakdownQuery.refetch()}
            >
              <RefreshCw className='mr-1 size-3' />
              {t('Retry')}
            </Button>
          )}
        </div>

        <div className='overflow-x-auto rounded-lg border'>
          <table className='w-full border-collapse text-[13px]'>
            <thead className='bg-muted/40 border-b'>
              <tr className='text-muted-foreground text-left text-xs font-medium'>
                <th scope='col' className='px-3 py-2 font-medium'>
                  {t('Model')}
                </th>
                <th scope='col' className='w-[180px] px-3 py-2 font-medium'>
                  {t('Total Tokens')}
                </th>
                <th scope='col' className='px-3 py-2 font-medium'>
                  {t('Cache')}
                </th>
                <th scope='col' className='px-3 py-2 text-right font-medium'>
                  {t('Historical recorded fees')}
                </th>
              </tr>
            </thead>
            <tbody>
              {breakdownQuery.isLoading &&
                ['a', 'b', 'c'].map((rowKey) => (
                  <tr
                    key={`model-skeleton-${rowKey}`}
                    className='border-b last:border-b-0'
                  >
                    <td className='px-3 py-2'>
                      <Skeleton className='h-6 w-32' />
                    </td>
                    <td className='px-3 py-2'>
                      <Skeleton className='h-5 w-28' />
                    </td>
                    <td className='px-3 py-2'>
                      <Skeleton className='h-5 w-16' />
                    </td>
                    <td className='px-3 py-2 text-right'>
                      <Skeleton className='ml-auto h-5 w-16' />
                    </td>
                  </tr>
                ))}
              {!breakdownQuery.isLoading && breakdownFailed && (
                <tr>
                  <td
                    colSpan={4}
                    className='text-destructive px-3 py-6 text-center text-xs'
                  >
                    {t('Failed to load')}
                  </td>
                </tr>
              )}
              {!breakdownQuery.isLoading &&
                !breakdownFailed &&
                breakdownItems.length === 0 && (
                  <tr>
                    <td
                      colSpan={4}
                      className='text-muted-foreground px-3 py-6 text-center text-xs'
                    >
                      {t('No data')}
                    </td>
                  </tr>
                )}
              {!breakdownQuery.isLoading &&
                !breakdownFailed &&
                breakdownItems.map((item) => (
                  <ModelBreakdownRow
                    key={`${item.user_id ?? 0}-${item.model_name ?? ''}`}
                    item={item}
                    isFocused={
                      Boolean(target?.focusedModel) &&
                      item.model_name === target?.focusedModel
                    }
                    totalQuota={breakdownTotalQuota}
                    totalTokens={breakdownTotalTokens}
                    locale={locale}
                  />
                ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2: Recent Usage Logs */}
      <section className='space-y-2'>
        <div className='flex items-center justify-between gap-2'>
          <div className='flex items-center gap-1.5 text-sm font-semibold'>
            <ScrollText className='text-muted-foreground size-4' />
            <span>{t('Recent usage logs')}</span>
          </div>
          <div className='flex items-center gap-1.5'>
            {logsFailed && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-7 text-xs'
                onClick={() => void logsQuery.refetch()}
              >
                <RefreshCw className='mr-1 size-3' />
                {t('Retry')}
              </Button>
            )}
            {props.onOpenUsageLogs && hasUsername && (
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='text-primary h-7 px-2 text-xs'
                onClick={() => {
                  props.onOpenUsageLogs?.({
                    username: username.trim(),
                    start: props.start,
                    end: props.end,
                  })
                  props.onOpenChange(false)
                }}
              >
                {t('View Usage Logs')}
                <ExternalLink className='ml-1 size-3' />
              </Button>
            )}
          </div>
        </div>

        <div className='overflow-x-auto rounded-lg border'>
          <table className='w-full border-collapse text-[13px]'>
            <thead className='bg-muted/40 border-b'>
              <tr className='text-muted-foreground text-left text-xs font-medium'>
                <th scope='col' className='px-3 py-2 font-medium'>
                  {t('Time')} / {t('Type')}
                </th>
                <th scope='col' className='px-3 py-2 font-medium'>
                  {t('Model')}
                </th>
                <th scope='col' className='px-3 py-2 font-medium'>
                  {t('Token')}
                </th>
                <th scope='col' className='px-3 py-2 text-right font-medium'>
                  {t('Cost')}
                </th>
              </tr>
            </thead>
            <tbody>
              {logsQuery.isLoading &&
                ['a', 'b', 'c'].map((rowKey) => (
                  <tr
                    key={`log-skeleton-${rowKey}`}
                    className='border-b last:border-b-0'
                  >
                    <td className='px-3 py-2'>
                      <Skeleton className='h-5 w-28' />
                    </td>
                    <td className='px-3 py-2'>
                      <Skeleton className='h-6 w-28' />
                    </td>
                    <td className='px-3 py-2'>
                      <Skeleton className='h-5 w-20' />
                    </td>
                    <td className='px-3 py-2 text-right'>
                      <Skeleton className='ml-auto h-5 w-16' />
                    </td>
                  </tr>
                ))}
              {!logsQuery.isLoading && logsFailed && (
                <tr>
                  <td
                    colSpan={4}
                    className='text-destructive px-3 py-6 text-center text-xs'
                  >
                    {t('Failed to load')}
                  </td>
                </tr>
              )}
              {!logsQuery.isLoading &&
                !logsFailed &&
                recentLogs.length === 0 && (
                  <tr>
                    <td
                      colSpan={4}
                      className='text-muted-foreground px-3 py-6 text-center text-xs'
                    >
                      {t('No Logs Found')}
                    </td>
                  </tr>
                )}
              {!logsQuery.isLoading &&
                !logsFailed &&
                recentLogs.map((log) => (
                  <RecentLogRow key={log.id} log={log} locale={locale} />
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </Dialog>
  )
}
