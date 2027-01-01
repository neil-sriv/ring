import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { AxiosError, type AxiosResponse } from "axios"
import { useState } from "react"
import { Toaster } from "sonner"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { InboxItemResponse } from "../../client"
import { client } from "../../client/client.gen"
import { REQUEST_TIMEOUT_MS } from "../../util/requestTimeout"
import { InboxBell } from "./InboxBell"

const navigate = vi.fn()

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
}))

const unreadItem = {
  api_identifier: "inbx_1",
  title: "Loop ready",
  body: "Your group loop is ready to read.",
  target_api_id: "lttr_1",
  href: "/loops/lttr_1",
  read_at: null,
  created_at: "2026-11-28T12:00:00.000Z",
  unread: true,
} satisfies InboxItemResponse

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

function installGets() {
  vi.spyOn(client, "get").mockImplementation((async (options) => {
    const request = options as { url?: string }
    const url = request.url ?? ""
    if (url.includes("/unread-count")) {
      return ok({ unread_count: 1 })
    }
    if (url.includes("/notifications/inbox")) {
      return ok([unreadItem])
    }
    throw new Error(`unexpected GET ${url}`)
  }) as typeof client.get)
}

function InboxHarness() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: false },
          mutations: { retry: false },
        },
      }),
  )
  return (
    <QueryClientProvider client={queryClient}>
      <InboxBell />
      <Toaster />
    </QueryClientProvider>
  )
}

async function openInbox() {
  const trigger = await screen.findByRole("button", {
    name: /Inbox, 1 unread/i,
  })
  // jsdom click/pointerdown does not open Radix DropdownMenu; Enter does.
  trigger.focus()
  fireEvent.keyDown(trigger, { key: "Enter", code: "Enter", charCode: 13 })
  fireEvent.keyUp(trigger, { key: "Enter", code: "Enter", charCode: 13 })
  return trigger
}

afterEach(() => {
  cleanup()
  navigate.mockReset()
  vi.restoreAllMocks()
})

describe("InboxBell list load", () => {
  it("hides the decorative bell icon from assistive tech", async () => {
    installGets()
    render(<InboxHarness />)

    const trigger = await screen.findByRole("button", {
      name: /Inbox, 1 unread/i,
    })
    expect(trigger.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    )
  })

  it("shows Retry after list fails and recovers on click", async () => {
    let listCalls = 0
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/unread-count")) {
        return ok({ unread_count: 1 })
      }
      if (url.includes("/notifications/inbox")) {
        listCalls += 1
        if (listCalls === 1) {
          throw serverError("inbox list down")
        }
        return ok([unreadItem])
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    render(<InboxHarness />)
    await openInbox()

    expect(await screen.findByText("Couldn't load notifications")).toBeTruthy()
    expect(screen.queryByText("No notifications yet")).toBeNull()
    expect(screen.queryByRole("button", { name: /Loop ready/i })).toBeNull()

    fireEvent.click(await screen.findByRole("button", { name: "Retry" }))

    expect(
      await screen.findByRole("button", { name: /Loop ready/i }),
    ).toBeTruthy()
    expect(screen.queryByText("Couldn't load notifications")).toBeNull()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })

  it("still shows empty copy when the list succeeds with no items", async () => {
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/unread-count")) {
        return ok({ unread_count: 0 })
      }
      if (url.includes("/notifications/inbox")) {
        return ok([])
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    render(<InboxHarness />)
    const trigger = await screen.findByRole("button", { name: "Inbox" })
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "Enter", code: "Enter", charCode: 13 })
    fireEvent.keyUp(trigger, { key: "Enter", code: "Enter", charCode: 13 })

    expect(await screen.findByText("No notifications yet")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })
})

describe("InboxBell mark actions", () => {
  it("marks all read with a finite request timeout", async () => {
    installGets()
    const post = vi
      .spyOn(client, "post")
      .mockResolvedValue(
        ok(undefined) as Awaited<ReturnType<typeof client.post>>,
      )

    render(<InboxHarness />)
    await openInbox()
    fireEvent.click(
      await screen.findByRole("button", { name: "Mark all read" }),
    )

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const call = post.mock.calls[0]?.[0] as {
      url?: string
      timeout?: number
    }
    expect(call.url).toBe("/notifications/inbox/read-all")
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
  })

  it("marks one item read with a finite request timeout then navigates", async () => {
    installGets()
    const post = vi.spyOn(client, "post").mockResolvedValue(
      ok({
        ...unreadItem,
        unread: false,
        read_at: "2026-11-28T12:01:00.000Z",
      }) as Awaited<ReturnType<typeof client.post>>,
    )

    render(<InboxHarness />)
    await openInbox()
    fireEvent.click(await screen.findByRole("button", { name: /Loop ready/i }))

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const call = post.mock.calls[0]?.[0] as {
      url?: string
      path?: { inbox_api_id?: string }
      timeout?: number
    }
    expect(call.url).toBe("/notifications/inbox/{inbox_api_id}/read")
    expect(call.path?.inbox_api_id).toBe("inbx_1")
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith({
        to: "/loops/$loopId",
        params: { loopId: "lttr_1" },
      })
    })
  })

  it("recovers from a mark-all 500 and unlocks the action", async () => {
    installGets()
    vi.spyOn(client, "post").mockRejectedValue(serverError("inbox exploded"))

    render(<InboxHarness />)
    await openInbox()
    fireEvent.click(
      await screen.findByRole("button", { name: "Mark all read" }),
    )

    expect(await screen.findByText("Couldn't mark all as read")).toBeTruthy()
    expect(screen.getByText("inbox exploded")).toBeTruthy()

    await waitFor(() => {
      expect(
        (
          screen.getByRole("button", {
            name: "Mark all read",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(false)
    })
  })

  it("toasts Couldn't mark as read when opening an unread item fails", async () => {
    installGets()
    vi.spyOn(client, "post").mockRejectedValue(serverError("mark read failed"))

    render(<InboxHarness />)
    await openInbox()
    fireEvent.click(await screen.findByRole("button", { name: /Loop ready/i }))

    expect(await screen.findByText("Couldn't mark as read")).toBeTruthy()
    expect(screen.getByText("mark read failed")).toBeTruthy()
    await waitFor(() => {
      expect(navigate).toHaveBeenCalledWith({
        to: "/loops/$loopId",
        params: { loopId: "lttr_1" },
      })
    })
  })
})
