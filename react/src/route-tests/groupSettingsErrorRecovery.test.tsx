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

import type { GroupLinked, UserLinked } from "../client"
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

const ada = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
}

const currentUser = {
  ...ada,
  groups: [],
} satisfies UserLinked

const seedGroup = {
  name: "Cloud Seed Group",
  api_identifier: GROUP_ID,
  created_at: "2026-11-01T00:00:00.000Z",
  cycle_length: 14,
  members: [ada],
  admin: ada,
  default_questions: [
    {
      question_text: "What made you smile?",
      api_identifier: "dq_1",
      created_at: "2026-11-01T00:00:00.000Z",
    },
  ],
} satisfies GroupLinked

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
        throw new Error("group settings unavailable")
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

describe("group settings error recovery", () => {
  it("keeps the settings shell when the group query fails, then recovers on Try again", async () => {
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
        initialEntries: [`/groups/${GROUP_ID}/settings`],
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

    expect(
      await screen.findByRole("heading", { name: "Group Settings" }),
    ).toBeTruthy()
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy()

    flags.groupFail = true
    await act(async () => {
      await queryClient.resetQueries({
        queryKey: readGroupPartiesGroupGroupApiIdGetQueryKey({
          path: { group_api_id: GROUP_ID },
        }),
      })
    })

    expect(await screen.findByText("Couldn't load group settings")).toBeTruthy()
    expect(screen.getByText("group settings unavailable")).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Group Settings" })).toBeTruthy()
    expect(screen.getByRole("tab", { name: "Group Information" })).toBeTruthy()
    expect(screen.getByRole("tab", { name: "Membership" })).toBeTruthy()
    expect(screen.getByRole("tab", { name: "Loop Settings" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull()

    flags.groupFail = false
    queryClient.removeQueries({
      queryKey: readGroupPartiesGroupGroupApiIdGetQueryKey({
        path: { group_api_id: GROUP_ID },
      }),
    })
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByText("Couldn't load group settings")).toBeNull()
    })
  })
})
