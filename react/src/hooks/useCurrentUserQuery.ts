import { useQuery, useQueryClient } from "@tanstack/react-query"

import {
  currentUserQueryOptions,
  peekLastKnownCurrentUser,
  rememberCurrentUser,
} from "./meQuery"

/**
 * Subscribe to `/parties/me` without Suspense.
 *
 * Prefer this over a bare `useQuery(readUserMePartiesMeGetOptions())` when the
 * view can soft-fail: a mid-session refetch that empties the cache used to look
 * like endless "loading..." because callers only checked `!data`.
 *
 * `showMeRetry` stays true across an in-flight refetch so Retry can show
 * Retrying… instead of disappearing the moment refetch starts.
 */
export function useCurrentUserQuery(options?: { enabled?: boolean }) {
  const queryClient = useQueryClient()
  const query = useQuery({
    ...currentUserQueryOptions(),
    ...options,
  })

  if (query.data) {
    rememberCurrentUser(queryClient, query.data)
  }

  const currentUser = query.data ?? peekLastKnownCurrentUser(queryClient)
  const isIdentityKnown = currentUser !== undefined
  const showMeRetry = query.isError && !currentUser
  const isMePending = query.isPending && !currentUser && !query.isError

  return {
    currentUser,
    isIdentityKnown,
    isPending: query.isPending,
    isError: query.isError,
    isFetching: query.isFetching,
    refetch: query.refetch,
    showMeRetry,
    isMePending,
  }
}
