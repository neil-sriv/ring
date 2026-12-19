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

import type { GroupLinked, SearchHit, UserLinked } from "../client"
import {
  getUnreadCountNotificationsInboxUnreadCountGetQueryKey,
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  readGroupPartiesGroupGroupApiIdGetQueryKey,
  readSpotifyStatusSpotifyStatusGetQueryKey,
  readUserMePartiesMeGetQueryKey,
} from "../client/@tanstack/react-query.gen"
import { client } from "../client/client.gen"
import { routeTree } from "../routeTree.gen"

const GROUP_ID = "grp_seed"
const QUERY = "cloud"

const ada = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
}

const seedGroup = {
  name: "Cloud Seed Group",
  api_identifier: GROUP_ID,
  created_at: "2026-11-01T00:00:00.000Z",
  cycle_length: 7,
  members: [ada],
  admin: ada,
  default_questions: [],
} satisfies GroupLinked

const currentUser = {
  ...ada,
  groups: [
    {
      name: seedGroup.name,
      api_identifier: GROUP_ID,
      created_at: seedGroup.created_at,
      cycle_length: seedGroup.cycle_length,
    },
  ],
} satisfies UserLinked

const groupHit = {
  type: "group",
  api_identifier: GROUP_ID,
  title: "Cloud Seed Group",
  subtitle: "1 member",
} satisfies SearchHit

function ok(data: unknown) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  }
}

function installClient(flags: { groupFail: boolean }) {
  vi.spyOn(client, "get").mockImplementation((async (options) => {
    const request = options as {
      url?: string
      path?: { group_api_id?: string }
      query?: {
        query?: string
        group_api_id?: string
        participant_api_id?: string
        types?: string[]
        sort?: string
      }
    }
    const url = request.url ?? ""
    if (url.includes("/parties/me")) {
      return ok(currentUser)
    }
    if (url.includes("/letters/letters:dashboard")) {
      return ok({ upcoming: [], in_progress: [], recently_completed: [] })
    }
    if (url.includes("/parties/group/")) {
      if (flags.groupFail) {
        throw new Error("group members unavailable")
      }
      return ok(seedGroup)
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
    if (url.includes("/search/search")) {
      return ok({
        results: [groupHit],
        total: 1,
      })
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
  queryClient.setQueryData(
    readGroupPartiesGroupGroupApiIdGetQueryKey({
      path: { group_api_id: GROUP_ID },
    }),
    seedGroup,
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("search selected-group fetch Retry", () => {
  it("shows Retry when the selected group fetch fails, then recovers members", async () => {
    const flags = { groupFail: false }
    installClient(flags)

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
        initialEntries: [`/search?q=${QUERY}&group=${GROUP_ID}`],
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

    expect(await screen.findByRole("heading", { name: "Search" })).toBeTruthy()
    expect(await screen.findByRole("button", { name: "Group" })).toBeTruthy()
    // Responder menu is enabled once members load from the selected group.
    fireEvent.click(screen.getByRole("button", { name: "Responder" }))
    expect(await screen.findByText("Ada")).toBeTruthy()
    // Close the menu so later assertions stay stable.
    fireEvent.keyDown(document, { key: "Escape" })

    flags.groupFail = true
    await act(async () => {
      await queryClient.resetQueries({
        queryKey: readGroupPartiesGroupGroupApiIdGetQueryKey({
          path: { group_api_id: GROUP_ID },
        }),
      })
    })

    expect(await screen.findByText("Couldn't load group members")).toBeTruthy()
    expect(
      screen.getByText(
        "Responder filters need the selected group's member list.",
      ),
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
    // Group filter still shows the name from /me even while members failed.
    expect(screen.getByRole("button", { name: "Group" }).textContent).toContain(
      "Cloud Seed Group",
    )

    flags.groupFail = false
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    await waitFor(() => {
      expect(screen.queryByText("Couldn't load group members")).toBeNull()
    })
    fireEvent.click(screen.getByRole("button", { name: "Responder" }))
    expect(await screen.findByText("Ada")).toBeTruthy()
  })
})
