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
  listDocumentsNotebookDocumentsGetQueryKey,
  listLettersLettersLettersGetQueryKey,
  readGroupKeyValuesPartiesGroupGroupApiIdKeyValueGetQueryKey,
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

const group = {
  name: "Cloud Seed Group",
  api_identifier: GROUP_ID,
  created_at: "2026-11-01T00:00:00.000Z",
  cycle_length: 7,
  members: [ada],
  admin: ada,
  default_questions: [],
} satisfies GroupLinked

vi.mock("@microlink/react-json-view", () => ({
  default: function MockReactJson({
    src,
  }: {
    src: Record<string, unknown>
  }) {
    return <div data-testid="group-store-json">{JSON.stringify(src)}</div>
  },
}))

function ok(data: unknown) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  }
}

function installClient(flags: { documentsFail: boolean; storeFail: boolean }) {
  vi.spyOn(client, "get").mockImplementation((async (requestOptions) => {
    const request = requestOptions as {
      url?: string
      path?: { group_api_id?: string }
      query?: { group_api_id?: string }
    }
    const url = request.url ?? ""
    if (url.includes("/parties/me")) {
      return ok(currentUser)
    }
    if (url.includes("/letters/letters:dashboard")) {
      return ok({ upcoming: [], in_progress: [], recently_completed: [] })
    }
    if (url.includes("/letters/letters")) {
      return ok([])
    }
    if (url.includes("/key-value")) {
      if (flags.storeFail) {
        throw new Error("store unavailable")
      }
      return ok({ key_values: { hello: "world" } })
    }
    if (url.includes("/notebook/documents")) {
      if (flags.documentsFail) {
        throw new Error("documents unavailable")
      }
      return ok([])
    }
    if (url.includes("/parties/group/")) {
      return ok(group)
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
    group,
  )
  queryClient.setQueryData(
    listLettersLettersLettersGetQueryKey({
      query: {
        group_api_id: GROUP_ID,
        skip: undefined,
        limit: undefined,
      },
    }),
    [],
  )
}

async function renderGroupLoops(hash: "documents" | "store") {
  // The group page reads window.location.hash for the initial tab. Memory
  // history does not set window.location.hash, so set it before render.
  window.location.hash = hash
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
      initialEntries: [`/groups/${GROUP_ID}/loops`],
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
    await screen.findByRole("heading", { name: "Cloud Seed Group" }),
  ).toBeTruthy()
  return queryClient
}

afterEach(() => {
  cleanup()
  window.location.hash = ""
  vi.restoreAllMocks()
})

describe("group loops tab error isolation", () => {
  it("keeps the group shell when Documents fails, then recovers on Try again", async () => {
    const flags = { documentsFail: true, storeFail: false }
    installClient(flags)

    const queryClient = await renderGroupLoops("documents")

    expect(await screen.findByText("Couldn't load documents")).toBeTruthy()
    expect(screen.getByText("documents unavailable")).toBeTruthy()
    // Group shell (heading + tabs) must survive a Documents list failure.
    expect(
      screen.getByRole("heading", { name: "Cloud Seed Group" }),
    ).toBeTruthy()
    expect(screen.getByRole("tab", { name: "Loops" })).toBeTruthy()
    expect(screen.queryByText("Couldn't load group")).toBeNull()

    flags.documentsFail = false
    queryClient.removeQueries({
      queryKey: listDocumentsNotebookDocumentsGetQueryKey({
        query: { group_api_id: GROUP_ID },
      }),
    })
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByText("No documents yet")).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByText("Couldn't load documents")).toBeNull()
    })
  })

  it("keeps the group shell when Store fails, then recovers on Try again", async () => {
    const flags = { documentsFail: false, storeFail: true }
    installClient(flags)

    const queryClient = await renderGroupLoops("store")

    expect(await screen.findByText("Couldn't load store")).toBeTruthy()
    expect(screen.getByText("store unavailable")).toBeTruthy()
    expect(
      screen.getByRole("heading", { name: "Cloud Seed Group" }),
    ).toBeTruthy()
    expect(screen.getByRole("tab", { name: "Documents" })).toBeTruthy()
    expect(screen.queryByText("Couldn't load group")).toBeNull()

    flags.storeFail = false
    queryClient.removeQueries({
      queryKey: readGroupKeyValuesPartiesGroupGroupApiIdKeyValueGetQueryKey({
        path: { group_api_id: GROUP_ID },
      }),
    })
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByTestId("group-store-json")).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByText("Couldn't load store")).toBeNull()
    })
  })
})
