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
  within,
} from "@testing-library/react"
import { AxiosError, type AxiosResponse } from "axios"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { GroupLinked, UserLinked } from "../client"
import {
  getUnreadCountNotificationsInboxUnreadCountGetQueryKey,
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  listGroupsPartiesGroupsGetQueryKey,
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
  default_questions: [],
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
      query?: { user_api_id?: string }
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
    if (url.includes("/parties/groups")) {
      return ok([seedGroup])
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
    listGroupsPartiesGroupsGetQueryKey({
      query: { user_api_id: currentUser.api_identifier },
    }),
    [seedGroup],
  )
}

function openRowActionsMenu(row: HTMLElement) {
  const actionsTrigger = within(row).getByRole("button")
  // jsdom click/pointerdown does not open Radix DropdownMenu; Enter does.
  actionsTrigger.focus()
  fireEvent.keyDown(actionsTrigger, {
    key: "Enter",
    code: "Enter",
    charCode: 13,
  })
  fireEvent.keyUp(actionsTrigger, {
    key: "Enter",
    code: "Enter",
    charCode: 13,
  })
  return actionsTrigger
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("groups page /me recovery", () => {
  it("keeps the groups list readable when /me fails, then restores Edit Group on Retry", async () => {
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
        initialEntries: ["/groups"],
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

    expect(await screen.findByRole("heading", { name: "Groups" })).toBeTruthy()
    expect(await screen.findByText("Cloud Seed Group")).toBeTruthy()

    const row = screen.getByText("Cloud Seed Group").closest("tr")
    expect(row).toBeTruthy()
    openRowActionsMenu(row as HTMLElement)
    expect(
      await screen.findByRole("menuitem", { name: /Edit Group/i }),
    ).toBeTruthy()
    expect(screen.getByRole("menuitem", { name: /Settings/i })).toBeTruthy()
    // Close the menu before faulting /me so we re-open against the new state.
    fireEvent.keyDown(document, { key: "Escape" })

    flags.meFail = true
    await act(async () => {
      await queryClient.resetQueries({
        queryKey: readUserMePartiesMeGetQueryKey(),
      })
    })

    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
    expect(screen.getByText("Cloud Seed Group")).toBeTruthy()

    openRowActionsMenu(row as HTMLElement)
    expect(
      await screen.findByRole("menuitem", { name: /Add Members/i }),
    ).toBeTruthy()
    expect(screen.queryByRole("menuitem", { name: /Edit Group/i })).toBeNull()
    expect(screen.queryByRole("menuitem", { name: /Settings/i })).toBeNull()
    fireEvent.keyDown(document, { key: "Escape" })

    flags.meFail = false
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    await waitFor(() => {
      expect(screen.queryByText("Couldn't load your profile")).toBeNull()
    })

    openRowActionsMenu(row as HTMLElement)
    expect(
      await screen.findByRole("menuitem", { name: /Edit Group/i }),
    ).toBeTruthy()
    expect(screen.getByRole("menuitem", { name: /Settings/i })).toBeTruthy()
  })
})
