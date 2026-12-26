import { queryOptions, type QueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"

import type { UserLinked } from "../client"
import { readUserMePartiesMeGetOptions } from "../client/@tanstack/react-query.gen"

const ME_RETRY_MAX = 3
const ME_RETRY_DELAY_CAP_MS = 8_000
const ME_ERROR_REFETCH_MS = 15_000

const lastKnownByClient = new WeakMap<QueryClient, UserLinked>()

export function isMeAuthError(error: unknown): boolean {
  if (!isAxiosError(error)) {
    return false
  }
  const status = error.response?.status
  return status === 401 || status === 403
}

export function shouldRetryMeQuery(
  failureCount: number,
  error: unknown,
): boolean {
  if (isMeAuthError(error)) {
    return false
  }
  return failureCount < ME_RETRY_MAX
}

export function meQueryRetryDelay(attemptIndex: number): number {
  return Math.min(1000 * 2 ** attemptIndex, ME_RETRY_DELAY_CAP_MS)
}

export function rememberCurrentUser(
  queryClient: QueryClient,
  user: UserLinked,
): void {
  lastKnownByClient.set(queryClient, user)
}

export function peekLastKnownCurrentUser(
  queryClient: QueryClient,
): UserLinked | undefined {
  return lastKnownByClient.get(queryClient)
}

export function forgetCurrentUser(queryClient: QueryClient): void {
  lastKnownByClient.delete(queryClient)
  // Keep /me observers subscribed. `setQueryData(..., undefined)` is a no-op
  // in TanStack Query v5; reset clears cached Ada so they cannot remember her
  // again from `query.data` during the impersonated refetch.
  void queryClient.resetQueries({
    queryKey: currentUserQueryOptions().queryKey,
  })
}

const isVitest = import.meta.env.MODE === "test"

export function currentUserQueryOptions() {
  return queryOptions({
    ...readUserMePartiesMeGetOptions(),
    retry: isVitest ? false : shouldRetryMeQuery,
    retryDelay: isVitest ? 0 : meQueryRetryDelay,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: (query) => {
      if (isVitest || query.state.status !== "error") {
        return false
      }
      if (isMeAuthError(query.state.error)) {
        return false
      }
      return ME_ERROR_REFETCH_MS
    },
  })
}
