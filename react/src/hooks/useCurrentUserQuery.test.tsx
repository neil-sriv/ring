import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { AxiosError, type AxiosResponse } from "axios"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { UserLinked } from "../client"
import { client } from "../client/client.gen"
import { currentUserQueryOptions, shouldRetryMeQuery } from "./meQuery"
import { useCurrentUserQuery } from "./useCurrentUserQuery"

const meUser = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
  groups: [],
} satisfies UserLinked

function ok<T>(data: T) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  } as AxiosResponse<T>
}

function httpError(status: number, detail: string) {
  const error = new AxiosError(`Request failed with status code ${status}`)
  error.response = {
    data: { detail },
    status,
    statusText: "Error",
    headers: {},
    config: {},
  } as AxiosResponse
  return error
}

function wrapper() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("useCurrentUserQuery", () => {
  it("exposes showMeRetry when /me fails with no cached user", async () => {
    vi.spyOn(client, "get").mockRejectedValue(httpError(500, "boom"))

    const { result } = renderHook(() => useCurrentUserQuery(), {
      wrapper: wrapper(),
    })

    await waitFor(() => {
      expect(result.current.showMeRetry).toBe(true)
    })
    expect(result.current.currentUser).toBeUndefined()
    expect(result.current.isIdentityKnown).toBe(false)
    expect(result.current.isMePending).toBe(false)
  })

  it("clears showMeRetry after a successful refetch", async () => {
    vi.spyOn(client, "get")
      .mockRejectedValueOnce(httpError(500, "boom"))
      .mockResolvedValueOnce(ok(meUser))

    const { result } = renderHook(() => useCurrentUserQuery(), {
      wrapper: wrapper(),
    })

    await waitFor(() => {
      expect(result.current.showMeRetry).toBe(true)
    })

    await result.current.refetch()

    await waitFor(() => {
      expect(result.current.showMeRetry).toBe(false)
    })
    expect(result.current.currentUser?.api_identifier).toBe("usr_ada")
    expect(result.current.isIdentityKnown).toBe(true)
  })

  it("keeps the last known user when a later /me fetch fails", async () => {
    vi.spyOn(client, "get")
      .mockResolvedValueOnce(ok(meUser))
      .mockRejectedValue(httpError(500, "boom"))

    const { result } = renderHook(() => useCurrentUserQuery(), {
      wrapper: wrapper(),
    })

    await waitFor(() => {
      expect(result.current.currentUser?.api_identifier).toBe("usr_ada")
    })

    await result.current.refetch()

    await waitFor(() => {
      expect(result.current.isError).toBe(true)
    })
    expect(result.current.currentUser?.api_identifier).toBe("usr_ada")
    expect(result.current.isIdentityKnown).toBe(true)
    expect(result.current.showMeRetry).toBe(false)
  })

  it("does not retry 401 when the production retry policy is enabled", async () => {
    const getSpy = vi
      .spyOn(client, "get")
      .mockRejectedValue(httpError(401, "unauthorized"))

    const { result } = renderHook(
      () =>
        useQuery({
          ...currentUserQueryOptions(),
          retry: shouldRetryMeQuery,
          retryDelay: 0,
        }),
      { wrapper: wrapper() },
    )

    await waitFor(() => {
      expect(result.current.isError).toBe(true)
    })
    expect(getSpy).toHaveBeenCalledTimes(1)
  })
})
