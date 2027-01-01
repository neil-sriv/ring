import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import type { AxiosError } from "axios"
import { Bell, Loader2 } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  getUnreadCountNotificationsInboxUnreadCountGetOptions,
  getUnreadCountNotificationsInboxUnreadCountGetQueryKey,
  listInboxNotificationsInboxGetOptions,
  listInboxNotificationsInboxGetQueryKey,
  readAllInboxNotificationsInboxReadAllPostMutation,
  readInboxItemNotificationsInboxInboxApiIdReadPostMutation,
} from "../../client/@tanstack/react-query.gen"
import type { InboxItemResponse } from "../../client/types.gen"
import useCustomToast from "../../hooks/useCustomToast"
import { useSubmitOnce } from "../../hooks/useSubmitOnce"
import { inboxDestination } from "../../util/inboxHref"
import { formatApiErrorDetail } from "../../util/misc"
import { REQUEST_TIMEOUT_MS } from "../../util/requestTimeout"

function formatInboxTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

export function InboxBell() {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const showToast = useCustomToast()
  const [open, setOpen] = useState(false)
  // Build options during render. Module scope runs before main.tsx
  // calls client.setConfig, and the generated query key freezes that
  // empty baseURL, so the request skips /api/v1 and Vite returns HTML.
  const listOptions = listInboxNotificationsInboxGetOptions({
    query: { limit: 20 },
  })
  const countOptions = getUnreadCountNotificationsInboxUnreadCountGetOptions()
  const { data: unread } = useQuery({
    ...countOptions,
    refetchInterval: 60_000,
  })
  const {
    data: items,
    isLoading,
    isError: listFailed,
    isFetching: listFetching,
    refetch: refetchList,
  } = useQuery({
    ...listOptions,
    enabled: open,
  })
  const inboxItems = Array.isArray(items) ? items : []
  const unreadCount = unread?.unread_count ?? 0
  // Keep Retry visible across an in-flight refetch (button shows Retrying…).
  const showListRetry = listFailed

  function refreshInbox() {
    void queryClient.invalidateQueries({
      queryKey: listInboxNotificationsInboxGetQueryKey({
        query: { limit: 20 },
      }),
    })
    void queryClient.invalidateQueries({
      queryKey: getUnreadCountNotificationsInboxUnreadCountGetQueryKey(),
    })
  }

  function toastInboxError(err: unknown, title: string) {
    const detail = (err as AxiosError<{ detail?: unknown }>).response?.data
      ?.detail
    showToast(
      title,
      formatApiErrorDetail(detail, "Couldn't update inbox. Please try again."),
      "error",
    )
  }

  const markRead = useMutation({
    ...readInboxItemNotificationsInboxInboxApiIdReadPostMutation(),
    onSuccess: refreshInbox,
    onError: (err) => {
      toastInboxError(err, "Couldn't mark as read")
    },
  })
  const markAll = useMutation({
    ...readAllInboxNotificationsInboxReadAllPostMutation(),
    onSuccess: refreshInbox,
    onError: (err) => {
      toastInboxError(err, "Couldn't mark all as read")
    },
  })
  const markAllOnce = useSubmitOnce()
  const openOnce = useSubmitOnce()

  async function openItem(item: InboxItemResponse) {
    await openOnce.run(async () => {
      setOpen(false)
      if (item.unread) {
        try {
          await markRead.mutateAsync({
            path: { inbox_api_id: item.api_identifier },
            timeout: REQUEST_TIMEOUT_MS,
          })
        } catch {
          // onError already toasted; navigation does not depend on mark-read.
        }
      }
      await navigate(inboxDestination(item.href))
    })
  }

  async function handleMarkAllRead() {
    await markAllOnce.run(async () => {
      try {
        await markAll.mutateAsync({
          timeout: REQUEST_TIMEOUT_MS,
        })
      } catch {
        // onError already toasted
      }
    })
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={
            unreadCount > 0 ? `Inbox, ${unreadCount} unread` : "Inbox"
          }
        >
          <Bell className="h-4 w-4" aria-hidden="true" />
          {unreadCount > 0 && (
            <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[0.625rem] font-medium text-primary-foreground">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0 sm:w-96">
        <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
          <p className="text-sm font-medium text-foreground">Inbox</p>
          {unreadCount > 0 && (
            <button
              type="button"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline disabled:opacity-50"
              disabled={markAll.isPending || markAllOnce.pending}
              onClick={() => {
                void handleMarkAllRead()
              }}
            >
              {(markAll.isPending || markAllOnce.pending) && (
                <Loader2 className="h-3 w-3 animate-spin" />
              )}
              Mark all read
            </button>
          )}
        </div>
        <div className="max-h-96 overflow-y-auto">
          {isLoading && (
            <div className="flex justify-center py-8">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          )}
          {!isLoading && showListRetry && inboxItems.length === 0 && (
            <div className="flex flex-col items-center gap-3 px-3 py-8 text-center">
              <p className="text-sm text-muted-foreground">
                Couldn't load notifications
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void refetchList()
                }}
                disabled={listFetching}
              >
                {listFetching ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Retrying...
                  </>
                ) : (
                  "Retry"
                )}
              </Button>
            </div>
          )}
          {!isLoading && showListRetry && inboxItems.length > 0 && (
            <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span>Couldn't load notifications.</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7"
                onClick={() => {
                  void refetchList()
                }}
                disabled={listFetching}
              >
                {listFetching ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Retrying...
                  </>
                ) : (
                  "Retry"
                )}
              </Button>
            </div>
          )}
          {!isLoading && !showListRetry && inboxItems.length === 0 && (
            <p className="px-3 py-8 text-center text-sm text-muted-foreground">
              No notifications yet
            </p>
          )}
          {inboxItems.map((item) => (
            <button
              key={item.api_identifier}
              type="button"
              className="flex w-full flex-col gap-0.5 border-b border-border px-3 py-2.5 text-left last:border-b-0 hover:bg-accent disabled:opacity-50"
              disabled={openOnce.pending}
              onClick={() => {
                void openItem(item)
              }}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span
                  className={
                    item.unread
                      ? "truncate text-sm font-medium text-foreground"
                      : "truncate text-sm text-muted-foreground"
                  }
                >
                  {item.title}
                </span>
                <span className="shrink-0 text-[0.6875rem] text-muted-foreground">
                  {formatInboxTime(item.created_at)}
                </span>
              </span>
              <span className="line-clamp-2 text-xs text-muted-foreground">
                {item.body}
              </span>
            </button>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
