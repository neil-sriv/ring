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
import { useEffect } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { DocumentResponse, UserLinked } from "../client"
import {
  getDocumentEndpointNotebookDocumentsDocumentApiIdGetQueryKey,
  getUnreadCountNotificationsInboxUnreadCountGetQueryKey,
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  readUserMePartiesMeGetQueryKey,
} from "../client/@tanstack/react-query.gen"
import { client } from "../client/client.gen"
import type { NotebookWsStatus } from "../components/Document/Editor"
import { routeTree } from "../routeTree.gen"

const DOC_ID = "doc_reconnect_ui"

const harness = vi.hoisted(() => {
  return {
    reconnect: vi.fn(),
  }
})

vi.mock("../components/Document/Editor", async () => {
  const actual = await vi.importActual<
    typeof import("../components/Document/Editor")
  >("../components/Document/Editor")
  return {
    ...actual,
    CollabEditor: ({
      onConnectionChange,
      onReconnectReady,
    }: {
      onConnectionChange?: (status: NotebookWsStatus) => void
      onReconnectReady?: (reconnect: (() => void) | null) => void
    }) => {
      useEffect(() => {
        onConnectionChange?.("connected")
        onConnectionChange?.("reconnecting")
        onReconnectReady?.(harness.reconnect)
        return () => {
          onReconnectReady?.(null)
        }
      }, [onConnectionChange, onReconnectReady])
      return <div>fake editor</div>
    },
  }
})

const currentUser = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
  groups: [],
} satisfies UserLinked

const document = {
  api_identifier: DOC_ID,
  name: "Reconnect me",
  content: "",
  latest_snapshot_version: 1,
  created_at: "2026-11-30T12:00:00.000Z",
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
  harness.reconnect.mockClear()
  vi.restoreAllMocks()
})

describe("document reconnect status", () => {
  it("shows a Reconnect control while the notebook socket is reconnecting", async () => {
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

    expect(await screen.findByText("Reconnecting...")).toBeTruthy()
    const reconnectButton = await screen.findByRole("button", {
      name: "Reconnect",
    })
    fireEvent.click(reconnectButton)

    await waitFor(() => {
      expect(harness.reconnect).toHaveBeenCalledTimes(1)
    })
  })
})
