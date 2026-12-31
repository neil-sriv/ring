import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { AxiosError, type AxiosResponse } from "axios"
import { useState } from "react"
import { Toaster } from "sonner"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { SpotifyLibrarySaveResponse, SpotifyStatus } from "../../client"
import { readSpotifyStatusSpotifyStatusGetQueryKey } from "../../client/@tanstack/react-query.gen"
import { client } from "../../client/client.gen"
import { AddSongsToSpotify } from "./AddSongsToSpotify"

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}))

const statusLinked = {
  configured: true,
  linked: true,
} satisfies SpotifyStatus

const saved = {
  saved_count: 3,
} satisfies SpotifyLibrarySaveResponse

function timeoutError() {
  return new AxiosError("timeout of 60000ms exceeded", AxiosError.ECONNABORTED)
}

function serverError(detail: string) {
  const error = new AxiosError("Request failed with status code 500")
  error.response = {
    data: { detail },
    status: 500,
    statusText: "Internal Server Error",
    headers: {},
    config: {},
  } as AxiosResponse
  return error
}

function ok<T>(data: T) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  } as Awaited<ReturnType<typeof client.get>>
}

function SaveHarness() {
  const [queryClient] = useState(() => {
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
        mutations: { retry: false },
      },
    })
    qc.setQueryData(readSpotifyStatusSpotifyStatusGetQueryKey(), statusLinked)
    return qc
  })
  return (
    <QueryClientProvider client={queryClient}>
      <AddSongsToSpotify loopApiId="lttr_seed" />
      <Toaster />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("AddSongsToSpotify", () => {
  it("saves with a finite request timeout", async () => {
    const post = vi.spyOn(client, "post").mockResolvedValue({
      data: saved,
      status: 200,
      statusText: "OK",
      headers: {},
      config: {},
    } as Awaited<ReturnType<typeof client.post>>)

    render(<SaveHarness />)

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Add these songs to your Spotify account",
      }),
    )

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const call = post.mock.calls[0]?.[0] as { timeout?: number }
    expect(call.timeout).toBe(60_000)

    expect(
      await screen.findByText("Saved 3 songs to your Spotify library."),
    ).toBeTruthy()
  })

  it("toasts Couldn't save songs to Spotify on timeout and unlocks the button", async () => {
    vi.spyOn(client, "post").mockRejectedValue(timeoutError())

    render(<SaveHarness />)

    const button = await screen.findByRole("button", {
      name: "Add these songs to your Spotify account",
    })
    fireEvent.click(button)

    expect(
      await screen.findByText("Couldn't save songs to Spotify"),
    ).toBeTruthy()
    expect(
      screen.getByText("Spotify request timed out. Please try again."),
    ).toBeTruthy()

    await waitFor(() => {
      expect((button as HTMLButtonElement).disabled).toBe(false)
    })
  })

  it("toasts Couldn't save songs to Spotify on API errors and unlocks the button", async () => {
    vi.spyOn(client, "post").mockRejectedValue(serverError("library failed"))

    render(<SaveHarness />)

    const button = await screen.findByRole("button", {
      name: "Add these songs to your Spotify account",
    })
    fireEvent.click(button)

    expect(
      await screen.findByText("Couldn't save songs to Spotify"),
    ).toBeTruthy()
    expect(screen.getByText("library failed")).toBeTruthy()
    await waitFor(() => {
      expect((button as HTMLButtonElement).disabled).toBe(false)
    })
  })

  it("toasts Couldn't link Spotify when authorize fails for an unlinked account", async () => {
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
        mutations: { retry: false },
      },
    })
    qc.setQueryData(readSpotifyStatusSpotifyStatusGetQueryKey(), {
      configured: true,
      linked: false,
    } satisfies SpotifyStatus)
    vi.spyOn(client, "post").mockRejectedValue(serverError("authorize failed"))

    render(
      <QueryClientProvider client={qc}>
        <AddSongsToSpotify loopApiId="lttr_seed" />
        <Toaster />
      </QueryClientProvider>,
    )

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Add these songs to your Spotify account",
      }),
    )

    expect(await screen.findByText("Couldn't link Spotify")).toBeTruthy()
    expect(screen.getByText("authorize failed")).toBeTruthy()
  })

  it("shows Retry after status load fails and recovers on click", async () => {
    let statusCalls = 0
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/spotify/status")) {
        statusCalls += 1
        if (statusCalls === 1) {
          throw serverError("spotify status down")
        }
        return ok(statusLinked)
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    render(<StatusFetchHarness />)

    expect(
      await screen.findByText("Couldn't load Spotify status."),
    ).toBeTruthy()
    expect(
      screen.queryByText(
        "Spotify linking is unavailable. This server has no Spotify app configured.",
      ),
    ).toBeNull()

    fireEvent.click(await screen.findByRole("button", { name: "Retry" }))

    expect(
      await screen.findByRole("button", {
        name: "Add these songs to your Spotify account",
      }),
    ).toBeTruthy()
    expect(screen.queryByText("Couldn't load Spotify status.")).toBeNull()
  })

  it("still shows unavailable when status reports not configured", async () => {
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/spotify/status")) {
        return ok({ configured: false, linked: false })
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    render(<StatusFetchHarness />)

    expect(
      await screen.findByText(
        "Spotify linking is unavailable. This server has no Spotify app configured.",
      ),
    ).toBeTruthy()
    expect(screen.queryByText("Couldn't load Spotify status.")).toBeNull()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })
})

function StatusFetchHarness() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false, staleTime: Number.POSITIVE_INFINITY },
          mutations: { retry: false },
        },
      }),
  )
  return (
    <QueryClientProvider client={queryClient}>
      <AddSongsToSpotify loopApiId="lttr_seed" />
      <Toaster />
    </QueryClientProvider>
  )
}
