import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRouter,
} from "@tanstack/react-router"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { routeTree } from "../routeTree.gen"

async function renderResetPassword() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({
      initialEntries: ["/reset-password/test-token"],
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
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("reset-password password visibility", () => {
  it("reveals both password fields from a labeled toggle", async () => {
    await renderResetPassword()

    const newPassword = screen.getByLabelText("New Password")
    const confirmPassword = screen.getByLabelText("Confirm Password")
    expect(newPassword.getAttribute("type")).toBe("password")
    expect(confirmPassword.getAttribute("type")).toBe("password")

    const showButtons = screen.getAllByRole("button", {
      name: "Show password",
    })
    expect(showButtons).toHaveLength(2)
    expect(showButtons[0].getAttribute("aria-controls")).toBe("password")
    expect(showButtons[1].getAttribute("aria-controls")).toBe(
      "confirm_password",
    )

    fireEvent.click(showButtons[0])

    expect(newPassword.getAttribute("type")).toBe("text")
    expect(confirmPassword.getAttribute("type")).toBe("text")
    expect(
      screen.getAllByRole("button", { name: "Hide password" }),
    ).toHaveLength(2)
  })
})
