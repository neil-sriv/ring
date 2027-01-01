import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { UserLinked } from "../../client"
import { client } from "../../client/client.gen"
import { CommandPalette } from "./CommandPalette"

const navigate = vi.fn()
const logout = vi.fn()
const onOpenChange = vi.fn()
const onOpenShortcutHelp = vi.fn()

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
}))

vi.mock("../../hooks/useAuth", () => ({
  default: () => ({ logout }),
}))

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

function renderPalette() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <CommandPalette
        open
        onOpenChange={onOpenChange}
        onOpenShortcutHelp={onOpenShortcutHelp}
      />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  // jsdom does not implement Element.scrollTo; the palette calls it on input.
  Element.prototype.scrollTo = vi.fn()
})

afterEach(() => {
  cleanup()
  navigate.mockReset()
  logout.mockReset()
  onOpenChange.mockReset()
  onOpenShortcutHelp.mockReset()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe("CommandPalette search retry", () => {
  it("shows Retry after search fails and recovers on click", async () => {
    let failSearch = true
    const get = vi.spyOn(client, "get").mockImplementation((async (options) => {
      const url = (options as { url?: string }).url ?? ""
      if (url.includes("/parties/me")) {
        return ok(currentUser)
      }
      if (url.includes("/search/search")) {
        if (failSearch) {
          throw new Error("search unavailable")
        }
        return ok({
          results: [
            {
              type: "letter",
              api_identifier: "lttr_hit",
              title: "Recovered letter",
              subtitle: "Cloud Seed Group",
              href_loop_id: "lttr_hit",
            },
          ],
          total: 1,
        })
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    renderPalette()

    const input = screen.getByPlaceholderText(/Search or jump to/)
    fireEvent.change(input, { target: { value: "zz" } })
    await vi.advanceTimersByTimeAsync(300)

    expect(await screen.findByText("Search failed.")).toBeTruthy()
    const retry = await screen.findByRole("button", { name: "Retry" })

    failSearch = false
    fireEvent.click(retry)

    expect(await screen.findByText("Recovered letter")).toBeTruthy()
    expect(screen.queryByText("Search failed.")).toBeNull()
    expect(
      get.mock.calls.some((call) => {
        const url = (call[0] as { url?: string } | undefined)?.url ?? ""
        return url.includes("/search/search")
      }),
    ).toBe(true)
  })

  it("shows Retry beside static matches when search fails", async () => {
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const url = (options as { url?: string }).url ?? ""
      if (url.includes("/parties/me")) {
        return ok(currentUser)
      }
      if (url.includes("/search/search")) {
        throw new Error("search unavailable")
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    renderPalette()

    const input = screen.getByPlaceholderText(/Search or jump to/)
    // "ho" matches the Home page entry while the API search fails.
    fireEvent.change(input, { target: { value: "ho" } })
    await vi.advanceTimersByTimeAsync(300)

    // Shortcut kbd text is part of the accessible name ("Home g h").
    expect(await screen.findByRole("button", { name: /Home/ })).toBeTruthy()
    expect(await screen.findByText("Search failed.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
  })

  it("hides decorative entry icons from assistive tech", async () => {
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const url = (options as { url?: string }).url ?? ""
      if (url.includes("/parties/me")) {
        return ok(currentUser)
      }
      if (url.includes("/search/search")) {
        return ok({ results: [], total: 0 })
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    renderPalette()

    const home = await screen.findByRole("button", { name: /Home/ })
    expect(home.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
  })
})
