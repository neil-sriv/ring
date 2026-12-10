import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRouter,
} from "@tanstack/react-router"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { UserLinked } from "../client"
import {
  getUnreadCountNotificationsInboxUnreadCountGetQueryKey,
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  readSpotifyStatusSpotifyStatusGetQueryKey,
  readUserMePartiesMeGetQueryKey,
  readUsersPartiesUsersGetQueryKey,
} from "../client/@tanstack/react-query.gen"
import { client } from "../client/client.gen"
import { routeTree } from "../routeTree.gen"

const currentUser = {
  email: "admin@example.com",
  name: "Admin",
  api_identifier: "usr_admin",
  admin: true,
  groups: [],
} satisfies UserLinked

const otherUser = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
}

function ok(data: unknown) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  }
}

function installClient(flags: { usersFail: boolean }) {
  vi.spyOn(client, "get").mockImplementation((async (requestOptions) => {
    const request = requestOptions as { url?: string }
    const url = request.url ?? ""
    if (url.includes("/parties/me")) {
      return ok(currentUser)
    }
    if (url.includes("/letters/letters:dashboard")) {
      return ok({ upcoming: [], in_progress: [], recently_completed: [] })
    }
    if (url.includes("/parties/users")) {
      if (flags.usersFail) {
        throw new Error("users unavailable")
      }
      return ok([currentUser, otherUser])
    }
    if (url.includes("/unread-count")) {
      return ok({ unread_count: 0 })
    }
    if (url.includes("/notifications/inbox")) {
      return ok([])
    }
    if (url.includes("/spotify/status")) {
      return ok({ configured: false, linked: false })
    }
    throw new Error(`unexpected GET ${url}`)
  }) as typeof client.get)
}

function seed(queryClient: QueryClient) {
  queryClient.setQueryData(readUserMePartiesMeGetQueryKey(), currentUser)
  queryClient.setQueryData(
    listDashboardLettersLettersLettersDashboardGetQueryKey(),
    { upcoming: [], in_progress: [], recently_completed: [] },
  )
  queryClient.setQueryData(
    getUnreadCountNotificationsInboxUnreadCountGetQueryKey(),
    { unread_count: 0 },
  )
  queryClient.setQueryData(readSpotifyStatusSpotifyStatusGetQueryKey(), {
    configured: false,
    linked: false,
  })
}

async function renderAdmin() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        staleTime: Number.POSITIVE_INFINITY,
        refetchOnMount: false,
        refetchOnWindowFocus: false,
      },
      mutations: { retry: false },
    },
  })
  seed(queryClient)
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({
      initialEntries: ["/admin"],
    }),
    context: {
      queryClient,
      auth: { user: currentUser, isAuthenticated: true },
    },
  })
  await router.load()
  await act(async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )
  })
  expect(await screen.findByRole("heading", { name: "Admin" })).toBeTruthy()
  return queryClient
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("admin users error recovery", () => {
  it("keeps the Admin shell when users fail, then recovers on Try again", async () => {
    const flags = { usersFail: true }
    installClient(flags)

    const queryClient = await renderAdmin()

    expect(await screen.findByText("Couldn't load users")).toBeTruthy()
    expect(screen.getByText("users unavailable")).toBeTruthy()
    // Page shell (heading + Add User) must survive a users list failure.
    expect(screen.getByRole("heading", { name: "Admin" })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Add User/i })).toBeTruthy()

    flags.usersFail = false
    queryClient.removeQueries({
      queryKey: readUsersPartiesUsersGetQueryKey(),
    })
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByText("Ada")).toBeTruthy()
    expect(screen.getAllByText("ada@example.com").length).toBeGreaterThan(0)
    await waitFor(() => {
      expect(screen.queryByText("Couldn't load users")).toBeNull()
    })
  })
})
