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
import type { ColumnDef, PaginationState } from '@tanstack/react-table'
import { Info } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { DataTablePage, useDataTable } from '@/components/data-table'
import { ErrorState } from '@/components/error-state'
import { StatusBadge } from '@/components/status-badge'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { getUserModelUsage } from '@/features/dashboard/api'
import {
  buildDefaultUserModelUsageFilters,
  buildUserModelUsageSearch,
  userModelUsageTimeRange,
} from '@/features/dashboard/lib/user-model-usage'
import type {
  UserModelUsageFilters,
  UserModelUsageItem,
  UserModelUsageSummary,
} from '@/features/dashboard/types'
import { ModelBadge } from '@/features/usage-logs/components/model-badge'
import { toIntlLocale } from '@/i18n/languages'
import { getUserAvatarFallback, getUserAvatarStyle } from '@/lib/avatar'
import { formatQuotaWithCurrency } from '@/lib/currency'
import { formatCompactNumber, formatNumber } from '@/lib/format'
import {
  isServerErrorCancelled,
  requireServerSuccess,
} from '@/lib/server-error-message'

import { UserModelUsageFilterBar } from './user-model-usage-filters'
import { UserModelUsageSummaryBar } from './user-model-usage-summary'
import {
  UserUsageDetailDialog,
  type UserUsageDetailTarget,
} from './user-usage-detail-dialog'

const DEFAULT_PAGE_SIZE = 20

interface UserModelUsageReportProps {
  /** Admin gate; the parent also refuses to render for non-admins. */
  enabled: boolean
  onOpenUsageLogs?: (params: {
    username: string
    model?: string
    start: number
    end: number
  }) => void
  onOpenUserManage?: (username: string) => void
}

function getUserModelUsageColumnClassName(columnId: string): string {
  return columnId === 'actions' ? 'py-2 text-right' : 'py-2'
}

function UsageCacheCell(props: {
  readTokens: number
  writeTokens: number
  locale: string
}) {
  const { t } = useTranslation()
  if (props.readTokens <= 0 && props.writeTokens <= 0) {
    return <span className='text-muted-foreground'>—</span>
  }

  return (
    <TooltipProvider delay={150}>
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              className='inline-flex cursor-default flex-wrap items-center gap-1'
              tabIndex={0}
            />
          }
        >
          {props.readTokens > 0 && (
            <Badge
              variant='outline'
              className='border-info/30 bg-info/10 text-info h-5 px-1.5 text-[11px] font-medium tabular-nums shadow-none'
            >
              ↓{formatCompactNumber(props.readTokens, props.locale)}
            </Badge>
          )}
          {props.writeTokens > 0 && (
            <Badge
              variant='outline'
              className='border-warning/30 bg-warning/10 text-warning h-5 px-1.5 text-[11px] font-medium tabular-nums shadow-none'
            >
              ↑{formatCompactNumber(props.writeTokens, props.locale)}
            </Badge>
          )}
        </TooltipTrigger>
        <TooltipContent className='space-y-0.5 text-xs tabular-nums'>
          <div>
            {t('Cache Read')}: {formatNumber(props.readTokens, props.locale)}
          </div>
          <div>
            {t('Cache Write')}: {formatNumber(props.writeTokens, props.locale)}
          </div>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function useUserModelUsageColumns(params: {
  onOpenDetail: (target: UserUsageDetailTarget) => void
  summaryQuota: number
}): ColumnDef<UserModelUsageItem>[] {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const { onOpenDetail, summaryQuota } = params

  return useMemo(() => {
    const formatFees = (quota: number) =>
      formatQuotaWithCurrency(quota, {
        digitsLarge: 4,
        digitsSmall: 6,
        abbreviate: false,
        locale,
      })

    return [
      {
        id: 'user',
        header: t('User'),
        size: 200,
        enableSorting: false,
        cell: ({ row }) => {
          const rawUsername = row.original.username?.trim() ?? ''
          const displayName = rawUsername || t('Unknown')
          const userId = row.original.user_id ?? 0
          const avatarKey = userId > 0 ? userId : displayName
          const avatarStyle = getUserAvatarStyle(avatarKey)
          const avatarFallback = getUserAvatarFallback(displayName)

          return (
            <button
              type='button'
              aria-label={t('View details for {{username}}', {
                username: displayName,
              })}
              onClick={() =>
                onOpenDetail({
                  userId,
                  username: rawUsername,
                  focusedModel: row.original.model_name,
                })
              }
              className='group flex max-w-full min-w-0 items-center gap-2 text-left'
            >
              <Avatar className='size-6 shrink-0'>
                <AvatarFallback
                  style={{
                    backgroundColor: avatarStyle.backgroundColor,
                    color: avatarStyle.color,
                  }}
                  className='text-[11px] font-medium'
                >
                  {avatarFallback}
                </AvatarFallback>
              </Avatar>
              <span className='min-w-0 truncate font-medium group-hover:underline'>
                {displayName}
              </span>
              {row.original.user_id != null && (
                <span
                  data-table-text='secondary'
                  className='text-muted-foreground shrink-0 font-mono text-xs tabular-nums'
                >
                  #{row.original.user_id}
                </span>
              )}
            </button>
          )
        },
        meta: { mobileTitle: true },
      },
      {
        id: 'model_name',
        header: t('Model'),
        size: 230,
        enableSorting: false,
        cell: ({ row }) => (
          <ModelBadge modelName={row.original.model_name || t('Unknown')} />
        ),
        meta: { mobileOrder: 10 },
      },
      {
        id: 'token_used',
        header: t('Total Tokens'),
        size: 140,
        enableSorting: false,
        cell: ({ row }) => (
          <span className='font-medium tabular-nums'>
            {formatNumber(row.original.token_used ?? 0, locale)}
          </span>
        ),
        meta: { mobileOrder: 20 },
      },
      {
        id: 'cache_tokens',
        header: t('Cache'),
        size: 165,
        enableSorting: false,
        cell: ({ row }) => (
          <UsageCacheCell
            readTokens={row.original.cache_read_tokens ?? 0}
            writeTokens={row.original.cache_creation_tokens ?? 0}
            locale={locale}
          />
        ),
        meta: { mobileOrder: 30 },
      },
      {
        id: 'quota',
        header: t('Historical recorded fees'),
        size: 185,
        enableSorting: false,
        cell: ({ row }) => {
          const quota = row.original.quota ?? 0
          const hasShare = summaryQuota > 0 && quota > 0
          const sharePct = hasShare
            ? Math.min(100, (quota / summaryQuota) * 100)
            : 0

          return (
            <div className='flex items-center gap-1.5 tabular-nums'>
              <StatusBadge
                copyable={false}
                size='sm'
                className='border-border/70 bg-muted/40 text-foreground rounded-md border px-2 py-0.5 font-mono font-medium tabular-nums'
                label={formatFees(quota)}
              />
              {hasShare && (
                <span className='text-muted-foreground text-xs'>
                  ({sharePct.toFixed(1)}%)
                </span>
              )}
            </div>
          )
        },
        meta: { mobileOrder: 40 },
      },
      {
        id: 'actions',
        header: () => <span className='sr-only'>{t('Details')}</span>,
        size: 90,
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-7 px-2 text-xs'
            onClick={() =>
              onOpenDetail({
                userId: row.original.user_id ?? 0,
                username: row.original.username?.trim() ?? '',
                focusedModel: row.original.model_name,
              })
            }
          >
            {t('Details')}
          </Button>
        ),
        meta: { mobileOrder: 50 },
      },
    ]
  }, [locale, onOpenDetail, summaryQuota, t])
}

function UserModelUsageNotes() {
  const { t } = useTranslation()
  const notes = [
    t(
      'Usage is summed into hourly buckets; the newest data appears after the next sync.'
    ),
    t(
      'Cache read and cache write tokens are recorded separately and are not simply added to the total token count.'
    ),
    t(
      'Fees are historical recorded amounts and exclude refunds. Showing them charges nothing.'
    ),
    t(
      'Data is unavailable for periods when usage recording or aggregation was turned off.'
    ),
  ]

  return (
    <ul className='text-muted-foreground grid gap-1 text-xs leading-relaxed'>
      {notes.map((note) => (
        <li key={note} className='flex items-start gap-1.5'>
          <Info
            className='mt-0.5 size-3.5 shrink-0 opacity-60'
            aria-hidden='true'
          />
          <span className='min-w-0'>{note}</span>
        </li>
      ))}
    </ul>
  )
}

function buildFilterKey(filters: UserModelUsageFilters): string {
  const { start, end } = userModelUsageTimeRange(filters)
  return JSON.stringify([
    start,
    end,
    filters.username.trim(),
    filters.models,
    filters.groups,
  ])
}

interface UserModelUsageResult {
  items: UserModelUsageItem[]
  total: number
  summary?: UserModelUsageSummary
}

export function UserModelUsageReport(props: UserModelUsageReportProps) {
  const { t } = useTranslation()
  const [applied, setApplied] = useState<UserModelUsageFilters>(() =>
    buildDefaultUserModelUsageFilters()
  )
  const [draft, setDraft] = useState<UserModelUsageFilters>(() => applied)
  const [detailTarget, setDetailTarget] =
    useState<UserUsageDetailTarget | null>(null)
  // Page state stays local: the report is a sub-view, so its table position is
  // not worth a URL schema of its own.
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: DEFAULT_PAGE_SIZE,
  })

  const timeRange = userModelUsageTimeRange(applied)
  const filterKey = buildFilterKey(applied)

  const usageQuery = useQuery<UserModelUsageResult, Error>({
    queryKey: [
      'dashboard',
      'user-model-usage',
      filterKey,
      pagination.pageIndex + 1,
      pagination.pageSize,
    ],
    enabled: props.enabled,
    staleTime: 30_000,
    // The report renders its own inline failure state, so the shared query
    // cache must not also raise a toast for the same failure.
    meta: { errorToast: false },
    // Keep rows only while the same filters are merely re-paged, so a total is
    // never shown next to a different filter's rows.
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[2] === filterKey ? previousData : undefined,
    queryFn: async ({ signal }) => {
      const search = buildUserModelUsageSearch({
        ...timeRange,
        username: applied.username,
        models: applied.models,
        groups: applied.groups,
        page: pagination.pageIndex + 1,
        pageSize: pagination.pageSize,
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
  })

  const items = usageQuery.data?.items ?? []
  const total = usageQuery.data?.total ?? 0
  const summary: UserModelUsageSummary | undefined = usageQuery.data?.summary
  // A cancelled request is not a data failure: React Query exposes it on the
  // query's own state while the restarted attempt is still in flight.
  const queryFailed =
    usageQuery.isError && !isServerErrorCancelled(usageQuery.error)

  const handleOpenDetail = useCallback((target: UserUsageDetailTarget) => {
    setDetailTarget(target)
  }, [])

  const columns = useUserModelUsageColumns({
    onOpenDetail: handleOpenDetail,
    summaryQuota: summary?.quota ?? 0,
  })

  const { table } = useDataTable({
    data: items,
    columns,
    totalCount: total,
    manualPagination: true,
    manualSorting: true,
    manualFiltering: true,
    columnFilters: [],
    pagination,
    onPaginationChange: setPagination,
    enableSorting: false,
    ensurePageInRange: (pageCount) => {
      if (
        usageQuery.isSuccess &&
        !usageQuery.isFetching &&
        pagination.pageIndex >= Math.max(1, pageCount)
      ) {
        setPagination((previous) => ({
          ...previous,
          pageIndex: Math.max(0, pageCount - 1),
        }))
      }
    },
  })

  const applyFilters = useCallback(() => {
    setPagination((previous) =>
      previous.pageIndex === 0 ? previous : { ...previous, pageIndex: 0 }
    )
    setApplied(draft)
  }, [draft])

  const resetFilters = useCallback(() => {
    const next = buildDefaultUserModelUsageFilters()
    setDraft(next)
    setPagination((previous) =>
      previous.pageIndex === 0 ? previous : { ...previous, pageIndex: 0 }
    )
    setApplied(next)
  }, [])

  const handleFilterByUser = useCallback((username: string) => {
    const trimmed = username.trim()
    setDraft((previous) => ({ ...previous, username: trimmed }))
    setPagination((previous) =>
      previous.pageIndex === 0 ? previous : { ...previous, pageIndex: 0 }
    )
    setApplied((previous) => ({ ...previous, username: trimmed }))
  }, [])

  if (!props.enabled) return null

  return (
    <div className='flex min-h-0 flex-col gap-3'>
      <UserModelUsageFilterBar
        draft={draft}
        onDraftChange={setDraft}
        onApply={applyFilters}
        onReset={resetFilters}
        loading={usageQuery.isFetching}
      />
      {queryFailed ? (
        <ErrorState
          title={t('Failed to load')}
          description={
            usageQuery.error instanceof Error ? usageQuery.error.message : ''
          }
          onRetry={() => void usageQuery.refetch()}
        />
      ) : (
        <>
          <UserModelUsageSummaryBar
            summary={summary}
            loading={usageQuery.isLoading}
          />
          <DataTablePage
            table={table}
            columns={columns}
            isLoading={usageQuery.isLoading}
            isFetching={usageQuery.isFetching}
            emptyTitle={t('No recorded usage found')}
            emptyDescription={t(
              'No recorded usage matches these filters. Try a wider time range or clear the filters.'
            )}
            skeletonKeyPrefix='user-model-usage'
            applyHeaderSize
            tableClassName='[&_[data-slot=table]]:text-[13px] [&_[data-slot=table]_td]:text-[13px] [&_[data-slot=table]_th]:text-[13px]'
            getColumnClassName={getUserModelUsageColumnClassName}
            afterTable={<UserModelUsageNotes />}
          />
        </>
      )}
      <UserUsageDetailDialog
        open={detailTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDetailTarget(null)
        }}
        target={detailTarget}
        start={timeRange.start}
        end={timeRange.end}
        onFilterByUser={handleFilterByUser}
        onOpenUsageLogs={props.onOpenUsageLogs}
        onOpenUserManage={props.onOpenUserManage}
      />
    </div>
  )
}
