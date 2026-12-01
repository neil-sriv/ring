import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRouter,
} from "@tanstack/react-router"
import {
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

function installClient() {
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
      const filtered =
        Boolean(request.query?.group_api_id) ||
        Boolean(request.query?.participant_api_id) ||
        Boolean(request.query?.types?.length) ||
        (request.query?.sort !== undefined &&
          request.query.sort !== "relevance")
      return ok({
        results: filtered ? [] : [groupHit],
        total: filtered ? 0 : 1,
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

describe("search empty-state clear filters", () => {
  it("clears URL filters from the empty state and restores results", async () => {
    installClient()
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
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )

    expect(await screen.findByText("No results")).toBeTruthy()
    expect(
      screen.getByText(
        `No results found for "${QUERY}" with the selected filters.`,
      ),
    ).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }))

    await waitFor(() => {
      expect(router.state.location.search).toEqual({ q: QUERY })
    })
    expect(await screen.findByText("Cloud Seed Group")).toBeTruthy()
    expect(screen.queryByText("No results")).toBeNull()
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull()
  })
})
