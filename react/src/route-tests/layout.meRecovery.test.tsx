import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRouter,
} from "@tanstack/react-router"
import { cleanup, render, screen } from "@testing-library/react"
import { AxiosError, type AxiosResponse } from "axios"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { UserLinked } from "../client"
import { client } from "../client/client.gen"
import { routeTree } from "../routeTree.gen"
import { Route as LayoutRoute } from "../routes/_layout"
import { Route as GroupsRoute } from "../routes/_layout/groups"

const currentUser = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
  groups: [],
} satisfies UserLinked

function ok(data: unknown) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  }
}

function httpError(status: number) {
  const error = new AxiosError(`Request failed with status code ${status}`)
  error.response = {
    data: { detail: "failed" },
    status,
    statusText: "Error",
    headers: {},
    config: {},
  } as AxiosResponse
  return error
}

function installClient(meStatus: number) {
  vi.spyOn(client, "get").mockImplementation((async (options) => {
    const request = options as {
      url?: string
    }
    const url = request.url ?? ""
    if (url.includes("/parties/me")) {
      if (meStatus === 200) {
        return ok(currentUser)
      }
      throw httpError(meStatus)
    }
    if (url.includes("/letters/letters:dashboard")) {
      return ok({ upcoming: [], in_progress: [], recently_completed: [] })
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
    if (url.includes("/parties/groups")) {
      return ok([])
    }
    throw new Error(`unexpected GET ${url}`)
  }) as typeof client.get)
}

async function renderPath(pathname: string) {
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
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [pathname] }),
    context: {
      queryClient,
      auth: { user: undefined, isAuthenticated: false },
    },
  })
  await router.load()
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return { queryClient, router }
}

type LayoutBeforeLoad = NonNullable<typeof LayoutRoute.options.beforeLoad>

async function runBeforeLoad(pathname: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const beforeLoad = LayoutRoute.options.beforeLoad as LayoutBeforeLoad
  return beforeLoad({
    context: {
      queryClient,
      auth: { user: undefined, isAuthenticated: false },
    },
    location: { pathname, searchStr: "" },
  } as Parameters<LayoutBeforeLoad>[0])
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("_layout /me beforeLoad and banner", () => {
  it("stays in the app shell with the profile banner on a 500 /me failure", async () => {
    installClient(500)
    const { router } = await renderPath("/")

    expect(router.state.location.pathname).toBe("/")
    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    expect(screen.getAllByText("Couldn't load your profile")).toHaveLength(1)
    expect(screen.queryByRole("heading", { name: "Welcome back" })).toBeNull()
  })

  it("redirects to login on 401", async () => {
    installClient(401)
    await expect(runBeforeLoad("/groups")).rejects.toMatchObject({
      isRedirect: true,
      to: "/login",
    })
  })

  it("redirects to login on 403", async () => {
    installClient(403)
    await expect(runBeforeLoad("/groups")).rejects.toMatchObject({
      isRedirect: true,
      to: "/login",
    })
  })

  it("does not redirect beforeLoad on a 500 /me failure", async () => {
    installClient(500)
    await expect(runBeforeLoad("/groups")).resolves.toBeUndefined()
  })

  it("does not redirect the /groups loader when auth.user is missing", () => {
    const loader = GroupsRoute.options.loader
    expect(loader).toBeDefined()
    const result = loader?.({
      context: {
        queryClient: new QueryClient(),
        auth: { user: undefined, isAuthenticated: false },
      },
    } as Parameters<NonNullable<typeof GroupsRoute.options.loader>>[0])
    expect(result).toBeUndefined()
  })

  it("keeps /groups in the shell with one profile banner on a 500 /me failure", async () => {
    installClient(500)
    const { router } = await renderPath("/groups")

    expect(router.state.location.pathname).toBe("/groups")
    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    expect(screen.getAllByText("Couldn't load your profile")).toHaveLength(1)
    expect(
      await screen.findByText("Groups will appear once your profile loads."),
    ).toBeTruthy()
    expect(screen.queryByRole("heading", { name: "Welcome back" })).toBeNull()
  })
})
