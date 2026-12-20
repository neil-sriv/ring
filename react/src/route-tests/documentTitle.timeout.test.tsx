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
import { afterEach, describe, expect, it, vi } from "vitest"

import type { DocumentResponse, UserLinked } from "../client"
import {
  getDocumentEndpointNotebookDocumentsDocumentApiIdGetQueryKey,
  getUnreadCountNotificationsInboxUnreadCountGetQueryKey,
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  readUserMePartiesMeGetQueryKey,
} from "../client/@tanstack/react-query.gen"
import { client } from "../client/client.gen"
import { routeTree } from "../routeTree.gen"
import { REQUEST_TIMEOUT_MS } from "../util/requestTimeout"

const DOC_ID = "doc_title_1"

const currentUser = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
  groups: [],
} satisfies UserLinked

const document = {
  api_identifier: DOC_ID,
  name: "Original title",
  content: "",
  latest_snapshot_version: 1,
  created_at: "2026-11-28T12:00:00.000Z",
  updated_at: null,
} satisfies DocumentResponse

function ok(data: unknown) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("document title update timeout", () => {
  it("saves a renamed title with a finite request timeout", async () => {
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/parties/me")) {
        return ok(currentUser)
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
      if (url.includes("/notebook/documents/")) {
        return ok(document)
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    const put = vi
      .spyOn(client, "put")
      .mockResolvedValue(
        ok({ ...document, name: "Renamed title" }) as Awaited<
          ReturnType<typeof client.put>
        >,
      )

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
    queryClient.setQueryData(readUserMePartiesMeGetQueryKey(), currentUser)
    queryClient.setQueryData(
      listDashboardLettersLettersLettersDashboardGetQueryKey(),
      { upcoming: [], in_progress: [], recently_completed: [] },
    )
    queryClient.setQueryData(
      getUnreadCountNotificationsInboxUnreadCountGetQueryKey(),
      { unread_count: 0 },
    )
    queryClient.setQueryData(
      getDocumentEndpointNotebookDocumentsDocumentApiIdGetQueryKey({
        path: { document_api_id: DOC_ID },
      }),
      document,
    )

    const router = createRouter({
      routeTree,
      history: createMemoryHistory({
        initialEntries: [`/documents/${DOC_ID}`],
      }),
      context: {
        queryClient,
        auth: { user: currentUser, isAuthenticated: true },
      },
    })
    await router.load()
    render(
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    )

    const titleButton = await screen.findByRole("button", {
      name: "Edit document title: Original title",
    })
    fireEvent.click(titleButton)
    const input = await screen.findByDisplayValue("Original title")
    fireEvent.change(input, { target: { value: "Renamed title" } })
    fireEvent.blur(input)

    await waitFor(() => {
      expect(put).toHaveBeenCalled()
    })

    const call = put.mock.calls[0]?.[0] as {
      url?: string
      body?: { name?: string }
      timeout?: number
    }
    expect(call.url).toBe("/notebook/documents/{document_api_id}")
    expect(call.body?.name).toBe("Renamed title")
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
  })
})
