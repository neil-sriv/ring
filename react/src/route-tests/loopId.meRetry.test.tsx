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
import { AxiosError, type AxiosResponse } from "axios"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { GroupLinked, PublicLetter, UserLinked } from "../client"
import {
  getUnreadCountNotificationsInboxUnreadCountGetQueryKey,
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  readGroupPartiesGroupGroupApiIdGetQueryKey,
  readLetterLettersLetterLetterApiIdGetQueryKey,
  readSpotifyStatusSpotifyStatusGetQueryKey,
  readUserMePartiesMeGetQueryKey,
} from "../client/@tanstack/react-query.gen"
import { client } from "../client/client.gen"
import { routeTree } from "../routeTree.gen"

const LOOP_ID = "lttr_in_progress"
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
  default_questions: [],
} satisfies GroupLinked

const inProgressLoop = {
  api_identifier: LOOP_ID,
  number: 2,
  status: "IN_PROGRESS",
  send_at: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
  created_at: "2026-11-01T00:00:00.000Z",
  title: "In progress issue",
  letter_type: "CYCLIC",
  group: {
    api_identifier: seedGroup.api_identifier,
    name: seedGroup.name,
    created_at: seedGroup.created_at,
    cycle_length: seedGroup.cycle_length,
  },
  questions: [],
  responders: [],
  participants: [ada],
} satisfies PublicLetter

function ok(data: unknown) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  }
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

function installClient(flags: { meFail: boolean }) {
  vi.spyOn(client, "get").mockImplementation((async (options) => {
    const request = options as {
      url?: string
      path?: { group_api_id?: string; letter_api_id?: string }
    }
    const url = request.url ?? ""
    if (url.includes("/parties/me")) {
      if (flags.meFail) {
        throw serverError("me unavailable")
      }
      return ok(currentUser)
    }
    if (url.includes("/letters/letters:dashboard")) {
      return ok({ upcoming: [], in_progress: [], recently_completed: [] })
    }
    if (url.includes("/letters/letter/")) {
      return ok(inProgressLoop)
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
    readLetterLettersLetterLetterApiIdGetQueryKey({
      path: { letter_api_id: LOOP_ID },
    }),
    inProgressLoop,
  )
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

describe("loop page /me recovery", () => {
  it("keeps the loop readable when /me fails, then restores Edit Loop on Retry", async () => {
    const flags = { meFail: false }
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
        initialEntries: [`/loops/${LOOP_ID}`],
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
      await screen.findByRole("heading", { name: "In progress issue" }),
    ).toBeTruthy()
    expect(
      await screen.findByRole("button", { name: "Edit Loop" }),
    ).toBeTruthy()

    flags.meFail = true
    await act(async () => {
      await queryClient.resetQueries({
        queryKey: readUserMePartiesMeGetQueryKey(),
      })
    })

    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    expect(screen.getAllByText("Couldn't load your profile")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
    expect(
      screen.getByRole("heading", { name: "In progress issue" }),
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Edit Loop" })).toBeTruthy()

    flags.meFail = false
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    await waitFor(() => {
      expect(screen.queryByText("Couldn't load your profile")).toBeNull()
    })
    expect(
      await screen.findByRole("button", { name: "Edit Loop" }),
    ).toBeTruthy()
  })
})
