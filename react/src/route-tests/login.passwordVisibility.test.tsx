import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  RouterProvider,
  createMemoryHistory,
  createRouter,
} from "@tanstack/react-router"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { routeTree } from "../routeTree.gen"

async function renderLogin() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({
      initialEntries: ["/login"],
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

describe("login password visibility", () => {
  it("toggles password input type and accessible label", async () => {
    await renderLogin()

    const password = screen.getByLabelText("Password")
    expect(password.getAttribute("type")).toBe("password")

    const showButton = screen.getByRole("button", { name: "Show password" })
    expect(showButton.getAttribute("aria-pressed")).toBe("false")
    expect(showButton.getAttribute("aria-controls")).toBe("password")

    fireEvent.click(showButton)

    expect(password.getAttribute("type")).toBe("text")
    const hideButton = screen.getByRole("button", { name: "Hide password" })
    expect(hideButton.getAttribute("aria-pressed")).toBe("true")

    fireEvent.click(hideButton)
    expect(password.getAttribute("type")).toBe("password")
    expect(
      screen
        .getByRole("button", { name: "Show password" })
        .getAttribute("aria-pressed"),
    ).toBe("false")
  })
})
