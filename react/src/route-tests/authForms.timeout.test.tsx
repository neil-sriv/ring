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
import { Toaster } from "sonner"
import { afterEach, describe, expect, it, vi } from "vitest"

import { client } from "../client/client.gen"
import { routeTree } from "../routeTree.gen"
import { REQUEST_TIMEOUT_MS } from "../util/requestTimeout"

function ok(data: unknown) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  }
}

function networkError() {
  return new AxiosError("Network Error", AxiosError.ERR_NETWORK)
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

async function renderAuthRoute(path: string) {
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
      <Toaster />
    </QueryClientProvider>,
  )
  return router
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
})

describe("auth form request timeouts", () => {
  it("logs in with a finite request timeout", async () => {
    const post = vi.spyOn(client, "post").mockImplementation((async (
      options,
    ) => {
      const request = options as { url?: string }
      if (request.url === "/login/access-token") {
        return ok({ access_token: "tok_test" })
      }
      if (request.url === "/parties/me") {
        return ok({
          email: "ada@example.com",
          name: "Ada",
          api_identifier: "usr_ada",
          admin: false,
          groups: [],
        })
      }
      throw new Error(`unexpected POST ${request.url}`)
    }) as typeof client.post)
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      if (request.url === "/parties/me") {
        return ok({
          email: "ada@example.com",
          name: "Ada",
          api_identifier: "usr_ada",
          admin: false,
          groups: [],
        })
      }
      return ok([])
    }) as typeof client.get)

    await renderAuthRoute("/login")

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }))

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const loginCall = post.mock.calls.find((call) => {
      const request = call[0] as { url?: string }
      return request.url === "/login/access-token"
    })?.[0] as { timeout?: number; body?: { username?: string } }

    expect(loginCall.timeout).toBe(REQUEST_TIMEOUT_MS)
    expect(loginCall.body?.username).toBe("ada@example.com")
  })

  it("recovers from a login 500 and unlocks Sign In", async () => {
    vi.spyOn(client, "post").mockRejectedValue(serverError("login exploded"))

    await renderAuthRoute("/login")

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }))

    expect(await screen.findByText("login exploded")).toBeTruthy()
    expect(screen.getByRole("alert").textContent).toBe("login exploded")
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Sign In" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false)
    })
  })

  it("shows a connection message on login network failure, not bad credentials", async () => {
    vi.spyOn(client, "post").mockRejectedValue(networkError())

    await renderAuthRoute("/login")

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }))

    expect(
      await screen.findByText(
        "Couldn't connect. Check your connection and try again.",
      ),
    ).toBeTruthy()
    expect(screen.queryByText("Incorrect email or password")).toBeNull()
    expect(screen.getByRole("alert").textContent).toBe(
      "Couldn't connect. Check your connection and try again.",
    )
    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Sign In" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false)
    })
  })

  it("shows a timeout message when login aborts with no response", async () => {
    vi.spyOn(client, "post").mockRejectedValue(
      new AxiosError("timeout of 8000ms exceeded", AxiosError.ECONNABORTED),
    )

    await renderAuthRoute("/login")

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }))

    expect(
      await screen.findByText("Request timed out. Please try again."),
    ).toBeTruthy()
    expect(screen.queryByText("Incorrect email or password")).toBeNull()
  })

  it("keeps Incorrect email or password for a 401 with no detail", async () => {
    const unauthorized = new AxiosError("Request failed with status code 401")
    unauthorized.response = {
      data: {},
      status: 401,
      statusText: "Unauthorized",
      headers: {},
      config: {},
    } as AxiosResponse
    vi.spyOn(client, "post").mockRejectedValue(unauthorized)

    await renderAuthRoute("/login")

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "wrong-password" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }))

    expect(await screen.findByText("Incorrect email or password")).toBeTruthy()
    expect(screen.getByRole("alert").textContent).toBe(
      "Incorrect email or password",
    )
  })

  it("shows a connection message on register network failure", async () => {
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string; path?: { token?: string } }
      if (request.url === "/invites/token/{token}") {
        return ok({
          email: "new@example.com",
          api_identifier: "inv_1",
          created_at: "2026-11-28T12:00:00.000Z",
          token: request.path?.token ?? "tok_invite",
          is_expired: false,
          inviter: {
            email: "ada@example.com",
            name: "Ada",
            api_identifier: "usr_ada",
            admin: false,
          },
          group: {
            name: "Cloud Seed Group",
            api_identifier: "grp_seed",
            created_at: "2026-11-28T12:00:00.000Z",
          },
        })
      }
      throw new Error(`unexpected GET ${request.url}`)
    }) as typeof client.get)
    vi.spyOn(client, "post").mockRejectedValue(networkError())

    await renderAuthRoute("/register/tok_invite")

    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: "New User" },
    })
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "new@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Register" }))

    expect(
      await screen.findByText(
        "Couldn't connect. Check your connection and try again.",
      ),
    ).toBeTruthy()
    expect(
      screen.queryByText("Registration failed. Please try again."),
    ).toBeNull()
    expect(screen.getByRole("alert").textContent).toBe(
      "Couldn't connect. Check your connection and try again.",
    )
  })

  it("registers with a finite request timeout", async () => {
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string; path?: { token?: string } }
      if (request.url === "/invites/token/{token}") {
        return ok({
          email: "new@example.com",
          api_identifier: "inv_1",
          created_at: "2026-11-28T12:00:00.000Z",
          token: request.path?.token ?? "tok_invite",
          is_expired: false,
          inviter: {
            email: "ada@example.com",
            name: "Ada",
            api_identifier: "usr_ada",
            admin: false,
          },
          group: {
            name: "Cloud Seed Group",
            api_identifier: "grp_seed",
            created_at: "2026-11-28T12:00:00.000Z",
          },
        })
      }
      throw new Error(`unexpected GET ${request.url}`)
    }) as typeof client.get)
    const post = vi.spyOn(client, "post").mockResolvedValue(
      ok({
        email: "new@example.com",
        name: "New User",
        api_identifier: "usr_new",
        admin: false,
        groups: [],
      }) as Awaited<ReturnType<typeof client.post>>,
    )

    await renderAuthRoute("/register/tok_invite")

    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: "New User" },
    })
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "new@example.com" },
    })
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Register" }))

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const call = post.mock.calls[0]?.[0] as {
      url?: string
      path?: { token?: string }
      timeout?: number
    }
    expect(call.url).toBe("/parties/register/{token}")
    expect(call.path?.token).toBe("tok_invite")
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
  })

  it("requests a password reset with a finite request timeout", async () => {
    const post = vi
      .spyOn(client, "post")
      .mockResolvedValue(
        ok({ message: "ok" }) as Awaited<ReturnType<typeof client.post>>,
      )

    await renderAuthRoute("/reset-password")

    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const call = post.mock.calls[0]?.[0] as {
      url?: string
      path?: { email?: string }
      timeout?: number
    }
    expect(call.url).toBe("/reset-password:request/{email}")
    expect(call.path?.email).toBe("ada@example.com")
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
    expect(await screen.findByText("Check your email.")).toBeTruthy()
  })

  it("resets password with a finite request timeout", async () => {
    const post = vi
      .spyOn(client, "post")
      .mockResolvedValue(
        ok({ message: "Password updated" }) as Awaited<
          ReturnType<typeof client.post>
        >,
      )

    await renderAuthRoute("/reset-password/tok_reset")

    fireEvent.change(screen.getByLabelText("New Password"), {
      target: { value: "newpassword123" },
    })
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "newpassword123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Reset Password" }))

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const call = post.mock.calls[0]?.[0] as {
      url?: string
      path?: { token?: string }
      timeout?: number
    }
    expect(call.url).toBe("/reset-password/{token}")
    expect(call.path?.token).toBe("tok_reset")
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
  })

  it("toasts Couldn't send reset email on a 500", async () => {
    vi.spyOn(client, "post").mockRejectedValue(serverError("request exploded"))

    await renderAuthRoute("/reset-password")
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))

    expect(await screen.findByText("Couldn't send reset email")).toBeTruthy()
    expect(screen.getByText("request exploded")).toBeTruthy()

    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false)
    })
  })

  it("toasts Couldn't send reset email when there is no response body", async () => {
    vi.spyOn(client, "post").mockRejectedValue(networkError())

    await renderAuthRoute("/reset-password")
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Continue" }))

    expect(await screen.findByText("Couldn't send reset email")).toBeTruthy()
    expect(
      screen.getByText("Something went wrong. Please try again."),
    ).toBeTruthy()
  })

  it("toasts Couldn't reset password on a 500", async () => {
    vi.spyOn(client, "post").mockRejectedValue(serverError("reset exploded"))

    await renderAuthRoute("/reset-password/tok_reset")
    fireEvent.change(screen.getByLabelText("New Password"), {
      target: { value: "newpassword123" },
    })
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "newpassword123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Reset Password" }))

    expect(await screen.findByText("Couldn't reset password")).toBeTruthy()
    expect(screen.getByText("reset exploded")).toBeTruthy()

    const submit = screen.getByRole("button", { name: "Reset Password" })
    await waitFor(() => {
      expect((submit as HTMLButtonElement).disabled).toBe(false)
    })
  })

  it("toasts Couldn't reset password when there is no response body", async () => {
    vi.spyOn(client, "post").mockRejectedValue(networkError())

    await renderAuthRoute("/reset-password/tok_reset")
    fireEvent.change(screen.getByLabelText("New Password"), {
      target: { value: "newpassword123" },
    })
    fireEvent.change(screen.getByLabelText("Confirm Password"), {
      target: { value: "newpassword123" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Reset Password" }))

    expect(await screen.findByText("Couldn't reset password")).toBeTruthy()
    expect(
      screen.getByText("Something went wrong. Please try again."),
    ).toBeTruthy()
  })
})
