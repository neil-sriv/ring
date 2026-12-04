import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { Toaster } from "sonner"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { PublicLetter, PublicQuestion, UserUnlinked } from "../../client"
import { readLetterLettersLetterLetterApiIdGetQueryKey } from "../../client/@tanstack/react-query.gen"
import { client } from "../../client/client.gen"
import { REQUEST_TIMEOUT_MS } from "../../util/requestTimeout"
import { useReorderLetterQuestions } from "./useReorderLetterQuestions"

function person(name: string, id: string): UserUnlinked {
  return {
    email: `${id}@example.com`,
    name,
    api_identifier: id,
    admin: false,
  }
}

const ada = person("Ada", "usr_ada")

function question(id: string, position: number, text: string): PublicQuestion {
  return {
    question_text: text,
    api_identifier: id,
    created_at: "2026-11-01T00:00:00.000Z",
    position,
    added_late: false,
    author: ada,
    responses: [],
  }
}

function letter(): PublicLetter {
  return {
    api_identifier: "lttr_test",
    status: "UPCOMING",
    send_at: "2026-12-20T00:00:00.000Z",
    created_at: "2026-11-01T00:00:00.000Z",
    title: "Weekly",
    letter_type: "CYCLIC",
    group: {
      api_identifier: "grp_test",
      name: "Test Group",
      created_at: "2026-11-01T00:00:00.000Z",
      cycle_length: 7,
    },
    questions: [question("q_1", 0, "First?"), question("q_2", 1, "Second?")],
    responders: [ada],
    participants: [ada],
  }
}

function wrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        {children}
        <Toaster />
      </QueryClientProvider>
    )
  }
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("useReorderLetterQuestions", () => {
  it("reorders with a finite request timeout", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const current = letter()
    queryClient.setQueryData(
      readLetterLettersLetterLetterApiIdGetQueryKey({
        path: { letter_api_id: current.api_identifier },
      }),
      current,
    )

    const reordered = {
      ...current,
      questions: [
        { ...current.questions[1], position: 0 },
        { ...current.questions[0], position: 1 },
      ],
    }
    const post = vi.spyOn(client, "post").mockResolvedValue({
      data: reordered,
      status: 200,
      statusText: "OK",
      headers: {},
      config: {},
    } as Awaited<ReturnType<typeof client.post>>)

    const { result } = renderHook(
      () => useReorderLetterQuestions(current.api_identifier),
      { wrapper: wrapper(queryClient) },
    )

    result.current.move(
      current.questions.map((q) => q.api_identifier),
      0,
      1,
    )

    await waitFor(() => {
      expect(post).toHaveBeenCalled()
    })

    const call = post.mock.calls[0]?.[0] as {
      timeout?: number
      url?: string
      body?: { question_api_identifiers?: string[] }
    }
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
    expect(call.url).toBe("/letters/letter/{letter_api_id}:reorder_questions")
    expect(call.body?.question_api_identifiers).toEqual(["q_2", "q_1"])
    await waitFor(() => {
      expect(result.current.pending).toBe(false)
    })
  })

  it("unlocks after a hung reorder rejects", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    const current = letter()
    queryClient.setQueryData(
      readLetterLettersLetterLetterApiIdGetQueryKey({
        path: { letter_api_id: current.api_identifier },
      }),
      current,
    )

    vi.spyOn(client, "post").mockRejectedValue(
      new Error("timeout of 8000ms exceeded"),
    )

    const { result } = renderHook(
      () => useReorderLetterQuestions(current.api_identifier),
      { wrapper: wrapper(queryClient) },
    )

    result.current.move(
      current.questions.map((q) => q.api_identifier),
      0,
      1,
    )

    await waitFor(() => {
      expect(result.current.pending).toBe(false)
    })
  })
})
