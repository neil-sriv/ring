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
import { AxiosError, type AxiosResponse } from "axios"
import { afterEach, describe, expect, it, vi } from "vitest"

import { client } from "../client/client.gen"
import { routeTree } from "../routeTree.gen"

function ok(data: unknown) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  }
}

function clientError(status: number, detail: string) {
  const error = new AxiosError(`Request failed with status code ${status}`)
  error.response = {
    data: { detail },
    status,
    statusText: "Bad Request",
    headers: {},
    config: {},
  } as AxiosResponse
  return error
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

const VALID_INVITE = {
  api_identifier: "inv_test",
  email: "new@example.com",
  token: "tok_valid",
  inviter: {
    email: "admin@example.com",
    name: "Admin",
    api_identifier: "usr_admin",
  },
  group: {
    name: "Cloud Seed Group",
    api_identifier: "grp_seed",
  },
}

async function renderRegister(path: string) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({
      initialEntries: [path],
    }),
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
  return router
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe("register invite validation recovery", () => {
  it("shows Retry on a transient validate failure, then the form", async () => {
    // Route loader ensureQueryData fails once, then useQuery remounts and
    // refetches (default refetchOnMount). Fail both so Retry is visible;
    // the third call is the user-driven Retry.
    let attempts = 0
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      if (request.url === "/invites/token/{token}") {
        attempts += 1
        if (attempts <= 2) {
          throw serverError("invite validate down")
        }
        return ok(VALID_INVITE)
      }
      throw new Error(`unexpected GET ${request.url}`)
    }) as typeof client.get)

    await renderRegister("/register/tok_valid")

    expect(await screen.findByText("Couldn't check invite")).toBeTruthy()
    expect(screen.queryByText("Invite link invalid")).toBeNull()
    expect(screen.queryByRole("button", { name: "Register" })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    expect(await screen.findByRole("button", { name: "Register" })).toBeTruthy()
    expect(screen.queryByText("Couldn't check invite")).toBeNull()
    expect(screen.queryByText("Invite link invalid")).toBeNull()
  })

  it("keeps Invite link invalid for a 400 token rejection", async () => {
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      if (request.url === "/invites/token/{token}") {
        throw clientError(400, "Invalid token")
      }
      throw new Error(`unexpected GET ${request.url}`)
    }) as typeof client.get)

    await renderRegister("/register/tok_bad")

    expect(await screen.findByText("Invite link invalid")).toBeTruthy()
    expect(screen.queryByText("Couldn't check invite")).toBeNull()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("keeps Retry visible across an in-flight refetch", async () => {
    let resolveRetry: ((value: ReturnType<typeof ok>) => void) | undefined
    let attempts = 0
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      if (request.url === "/invites/token/{token}") {
        attempts += 1
        // Fail loader + mount refetch; hang the user-driven Retry.
        if (attempts <= 2) {
          throw serverError("invite validate down")
        }
        return await new Promise<ReturnType<typeof ok>>((resolve) => {
          resolveRetry = resolve
        })
      }
      throw new Error(`unexpected GET ${request.url}`)
    }) as typeof client.get)

    await renderRegister("/register/tok_hang")

    expect(await screen.findByText("Couldn't check invite")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    expect(await screen.findByText("Retrying...")).toBeTruthy()
    expect(screen.getByText("Couldn't check invite")).toBeTruthy()

    resolveRetry?.(ok(VALID_INVITE))

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Register" })).toBeTruthy()
    })
  })
})
