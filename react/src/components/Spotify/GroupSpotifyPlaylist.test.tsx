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

import type { SpotifyPlaylistResponse, SpotifyStatus } from "../../client"
import { readSpotifyStatusSpotifyStatusGetQueryKey } from "../../client/@tanstack/react-query.gen"
import { client } from "../../client/client.gen"
import { GroupSpotifyPlaylist } from "./GroupSpotifyPlaylist"

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}))

const statusLinked = {
  configured: true,
  linked: true,
} satisfies SpotifyStatus

const playlist = {
  playlist_id: "pl_seed",
  playlist_url: "https://open.spotify.com/playlist/pl_seed",
  name: "Cloud Seed Group",
  track_count: 2,
} satisfies SpotifyPlaylistResponse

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

function notFoundError(detail: string) {
  const error = new AxiosError("Request failed with status code 404")
  error.response = {
    data: { detail },
    status: 404,
    statusText: "Not Found",
    headers: {},
    config: {},
  } as AxiosResponse
  return error
}

function PlaylistHarness() {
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
      <GroupSpotifyPlaylist groupId="grp_seed" groupName="Cloud Seed Group" />
      <Toaster />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("GroupSpotifyPlaylist", () => {
  it("ensures with a finite request timeout", async () => {
    vi.spyOn(client, "get").mockRejectedValue(
      notFoundError("no_spotify_playlist"),
    )

    const post = vi.spyOn(client, "post").mockResolvedValue({
      data: playlist,
      status: 200,
      statusText: "OK",
      headers: {},
      config: {},
    } as Awaited<ReturnType<typeof client.post>>)

    render(<PlaylistHarness />)

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Add this group's songs to your Spotify",
      }),
    )

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const call = post.mock.calls[0]?.[0] as { timeout?: number }
    expect(call.timeout).toBe(60_000)

    expect(
      await screen.findByText("Playlist updated in your Spotify account."),
    ).toBeTruthy()
  })

  it("toasts Couldn't update Spotify playlist on timeout and unlocks the button", async () => {
    vi.spyOn(client, "get").mockRejectedValue(
      notFoundError("no_spotify_playlist"),
    )
    vi.spyOn(client, "post").mockRejectedValue(timeoutError())

    render(<PlaylistHarness />)

    const button = await screen.findByRole("button", {
      name: "Add this group's songs to your Spotify",
    })
    fireEvent.click(button)

    expect(
      await screen.findByText("Couldn't update Spotify playlist"),
    ).toBeTruthy()
    expect(
      screen.getByText("Spotify request timed out. Please try again."),
    ).toBeTruthy()

    await waitFor(() => {
      expect((button as HTMLButtonElement).disabled).toBe(false)
    })
  })

  it("toasts Couldn't update Spotify playlist on API errors and unlocks the button", async () => {
    vi.spyOn(client, "get").mockRejectedValue(
      notFoundError("no_spotify_playlist"),
    )
    vi.spyOn(client, "post").mockRejectedValue(serverError("spotify exploded"))

    render(<PlaylistHarness />)

    const button = await screen.findByRole("button", {
      name: "Add this group's songs to your Spotify",
    })
    fireEvent.click(button)

    expect(
      await screen.findByText("Couldn't update Spotify playlist"),
    ).toBeTruthy()
    expect(screen.getByText("spotify exploded")).toBeTruthy()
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
        <GroupSpotifyPlaylist groupId="grp_seed" groupName="Cloud Seed Group" />
        <Toaster />
      </QueryClientProvider>,
    )

    fireEvent.click(
      await screen.findByRole("button", {
        name: "Add this group's songs to your Spotify",
      }),
    )

    expect(await screen.findByText("Couldn't link Spotify")).toBeTruthy()
    expect(screen.getByText("authorize failed")).toBeTruthy()
  })

  it("shows Retry after playlist load fails and recovers on click", async () => {
    let playlistCalls = 0
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/playlist")) {
        playlistCalls += 1
        if (playlistCalls === 1) {
          throw serverError("spotify playlist down")
        }
        return ok(playlist)
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    render(<PlaylistHarness />)

    expect(
      await screen.findByText("Couldn't load the Spotify playlist."),
    ).toBeTruthy()
    expect(screen.queryByText("Cloud Seed Group on Spotify")).toBeNull()

    fireEvent.click(await screen.findByRole("button", { name: "Retry" }))

    expect(
      await screen.findByRole("link", { name: /Cloud Seed Group on Spotify/i }),
    ).toBeTruthy()
    expect(screen.queryByText("Couldn't load the Spotify playlist.")).toBeNull()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("does not show Retry for a missing playlist 404", async () => {
    vi.spyOn(client, "get").mockRejectedValue(
      notFoundError("no_spotify_playlist"),
    )

    render(<PlaylistHarness />)

    expect(
      await screen.findByRole("button", {
        name: "Add this group's songs to your Spotify",
      }),
    ).toBeTruthy()
    expect(screen.queryByText("Couldn't load the Spotify playlist.")).toBeNull()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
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
      if (url.includes("/playlist")) {
        throw notFoundError("no_spotify_playlist")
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
        name: "Add this group's songs to your Spotify",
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
      <GroupSpotifyPlaylist groupId="grp_seed" groupName="Cloud Seed Group" />
      <Toaster />
    </QueryClientProvider>
  )
}
