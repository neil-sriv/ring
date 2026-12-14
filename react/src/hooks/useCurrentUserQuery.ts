import { useQuery } from "@tanstack/react-query"

import { readUserMePartiesMeGetOptions } from "../client/@tanstack/react-query.gen"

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
export function useCurrentUserQuery() {
  const query = useQuery({
    ...readUserMePartiesMeGetOptions(),
  })

  const currentUser = query.data
  const showMeRetry = query.isError && !currentUser
  const isMePending = query.isPending && !currentUser && !query.isError

  return {
    currentUser,
    isPending: query.isPending,
    isError: query.isError,
    isFetching: query.isFetching,
    refetch: query.refetch,
    showMeRetry,
    isMePending,
  }
}
