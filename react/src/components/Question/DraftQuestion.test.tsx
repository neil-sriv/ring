import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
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

import type {
  LetterStatus,
  PublicQuestion,
  UserLinked,
  UserUnlinked,
} from "../../client"
import { readUserMePartiesMeGetQueryKey } from "../../client/@tanstack/react-query.gen"
import { client } from "../../client/client.gen"
import { REQUEST_TIMEOUT_MS } from "../../util/requestTimeout"
import DraftQuestion from "./DraftQuestion"

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ invalidate: vi.fn() }),
}))

function person(name: string, id: string): UserUnlinked {
  return {
    email: `${id}@example.com`,
    name,
    api_identifier: id,
    admin: false,
  }
}

const me = person("Me", "usr_me")
const other = person("Other", "usr_other")

const currentUser = {
  ...me,
  groups: [],
} satisfies UserLinked

function question(
  author: UserUnlinked | null,
  withResponse = false,
  addedLate = true,
): PublicQuestion {
  return {
    question_text: "One good thing?",
    api_identifier: "q_1",
    created_at: "2026-11-01T00:00:00.000Z",
    position: 0,
    added_late: addedLate,
    author,
    responses: withResponse
      ? [
          {
            response_text: "The weather.",
            api_identifier: "resp_1",
            created_at: "2026-11-02T00:00:00.000Z",
            participant: other,
            images: [],
          },
        ]
      : [],
  }
}

function renderQuestion({
  author = me,
  withResponse = false,
  isGroupAdmin = false,
  letterStatus = "IN_PROGRESS",
  readOnly = false,
  addedLate = true,
}: {
  author?: UserUnlinked | null
  withResponse?: boolean
  isGroupAdmin?: boolean
  letterStatus?: LetterStatus
  readOnly?: boolean
  addedLate?: boolean
} = {}) {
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
  return render(
    <QueryClientProvider client={queryClient}>
      <DraftQuestion
        question={question(author, withResponse, addedLate)}
        loopApiId="lttr_test"
        readOnly={readOnly}
        isGroupAdmin={isGroupAdmin}
        letterStatus={letterStatus}
      />
      <Toaster />
    </QueryClientProvider>,
  )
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

async function openDeleteConfirm() {
  const button = deleteButton()
  expect(button).toBeTruthy()
  fireEvent.click(button as HTMLButtonElement)
  expect(
    await screen.findByRole("heading", { name: "Delete Question" }),
  ).toBeTruthy()
  // Alert dialog has its own Delete action; the card trigger is also named Delete.
  const actions = screen.getAllByRole("button", { name: "Delete" })
  return actions[actions.length - 1] as HTMLButtonElement
}

function deleteButton(): HTMLButtonElement | null {
  return screen.queryByRole("button", {
    name: "Delete",
  }) as HTMLButtonElement | null
}

function ok<T>(data: T) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  } as AxiosResponse<T>
}

function renderQuestionWithoutMe({
  author = me,
}: {
  author?: UserUnlinked | null
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <DraftQuestion
        question={question(author)}
        loopApiId="lttr_test"
        letterStatus="IN_PROGRESS"
      />
      <Toaster />
    </QueryClientProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("DraftQuestion /me recovery", () => {
  it("shows Retry instead of stuck loading when /me fails", async () => {
    vi.spyOn(client, "get").mockRejectedValue(serverError("boom"))

    renderQuestionWithoutMe()

    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
    expect(screen.getByText("One good thing?")).toBeTruthy()
    expect(screen.queryByText("loading...")).toBeNull()
  })

  it("recovers the answer form after Retry succeeds", async () => {
    vi.spyOn(client, "get")
      .mockRejectedValueOnce(serverError("boom"))
      .mockResolvedValueOnce(ok(currentUser))

    renderQuestionWithoutMe()

    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    await waitFor(() => {
      expect(screen.queryByText("Couldn't load your profile")).toBeNull()
    })
    expect(
      await screen.findByPlaceholderText("Type your response..."),
    ).toBeTruthy()
  })
})

describe("DraftQuestion delete", () => {
  it("shows Delete to the author of an unanswered question on an in-progress loop", async () => {
    renderQuestion()

    const button = deleteButton()
    expect(button).toBeTruthy()
    fireEvent.click(button as HTMLButtonElement)
    expect(
      await screen.findByRole("heading", { name: "Delete Question" }),
    ).toBeTruthy()
  })

  it("shows Delete to a group admin who did not author the question", () => {
    renderQuestion({ author: other, isGroupAdmin: true })
    expect(deleteButton()).toBeTruthy()
  })

  it("hides Delete from another member", () => {
    renderQuestion({ author: other, isGroupAdmin: false })
    expect(deleteButton()).toBeNull()
  })

  it("hides Delete when the question has a response", () => {
    renderQuestion({ withResponse: true, isGroupAdmin: true })
    expect(deleteButton()).toBeNull()
  })

  it("shows Delete on an upcoming loop while the answer box stays read-only", () => {
    renderQuestion({ letterStatus: "UPCOMING", readOnly: true })

    expect(deleteButton()).toBeTruthy()
    expect(
      (
        screen.getByPlaceholderText(
          "Type your response...",
        ) as HTMLTextAreaElement
      ).disabled,
    ).toBe(true)
  })

  it("keeps the answer box editable on an in-progress loop", () => {
    renderQuestion({ letterStatus: "IN_PROGRESS", readOnly: false })

    expect(
      (
        screen.getByPlaceholderText(
          "Type your response...",
        ) as HTMLTextAreaElement
      ).disabled,
    ).toBe(false)
  })

  it("hides Delete on a sent loop", () => {
    renderQuestion({
      letterStatus: "SENT",
      readOnly: true,
      isGroupAdmin: true,
    })
    expect(deleteButton()).toBeNull()
  })

  it("hides Delete on an upcoming loop once someone has answered", () => {
    renderQuestion({
      letterStatus: "UPCOMING",
      readOnly: true,
      withResponse: true,
      isGroupAdmin: true,
    })
    expect(deleteButton()).toBeNull()
  })

  it("submits delete with a finite request timeout", async () => {
    const del = vi.spyOn(client, "delete").mockResolvedValue({
      data: undefined,
      status: 200,
      statusText: "OK",
      headers: {},
      config: {},
    } as Awaited<ReturnType<typeof client.delete>>)

    renderQuestion()
    const confirm = await openDeleteConfirm()
    fireEvent.click(confirm)

    await waitFor(() => {
      expect(del).toHaveBeenCalled()
    })

    const call = del.mock.calls[0]?.[0] as {
      timeout?: number
      url?: string
    }
    expect(call.timeout).toBe(20_000)
    expect(call.url).toBe("/questions/question/{question_api_id}")

    expect(
      await screen.findByText("Question deleted successfully."),
    ).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull()
    })
  })

  it("recovers from a 500 and lets the delete dialog close", async () => {
    vi.spyOn(client, "delete").mockRejectedValue(serverError("delete exploded"))

    renderQuestion()
    const confirm = await openDeleteConfirm()
    fireEvent.click(confirm)

    expect(await screen.findByText("Something went wrong.")).toBeTruthy()
    expect(screen.getByText("delete exploded")).toBeTruthy()

    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false)
    })
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull()
    })
  })

  it("recovers from a network error with no response body", async () => {
    vi.spyOn(client, "delete").mockRejectedValue(networkError())

    renderQuestion()
    const confirm = await openDeleteConfirm()
    fireEvent.click(confirm)

    expect(await screen.findByText("Something went wrong.")).toBeTruthy()
    expect(
      screen.getByText("Something went wrong. Please try again."),
    ).toBeTruthy()

    await waitFor(() => {
      expect(
        (screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false)
    })
  })
})

describe("DraftQuestion upsert timeout", () => {
  it("submits answer upsert with a finite request timeout", async () => {
    const post = vi.spyOn(client, "post").mockResolvedValue({
      data: {
        ...question(me),
        responses: [
          {
            response_text: "Hello",
            api_identifier: "resp_new",
            created_at: "2026-11-02T00:00:00.000Z",
            participant: me,
            images: [],
          },
        ],
      },
      status: 200,
      statusText: "OK",
      headers: {},
      config: {},
    } as Awaited<ReturnType<typeof client.post>>)

    renderQuestion({ letterStatus: "IN_PROGRESS", readOnly: false })
    fireEvent.change(screen.getByPlaceholderText("Type your response..."), {
      target: { value: "Hello" },
    })

    await waitFor(
      () => {
        expect(post).toHaveBeenCalled()
      },
      { timeout: 3000 },
    )

    const call = post.mock.calls[0]?.[0] as {
      timeout?: number
      url?: string
    }
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
    expect(call.url).toBe(
      "/questions/question/{question_api_id}:upsert_response",
    )
    expect(await screen.findByText("Saved")).toBeTruthy()
  })

  it("clears Saving... after an upsert timeout error", async () => {
    const timeoutError = new AxiosError(
      "timeout of 8000ms exceeded",
      AxiosError.ECONNABORTED,
    )
    const post = vi.spyOn(client, "post").mockRejectedValue(timeoutError)

    renderQuestion({ letterStatus: "IN_PROGRESS", readOnly: false })
    fireEvent.change(screen.getByPlaceholderText("Type your response..."), {
      target: { value: "Stuck" },
    })

    await waitFor(
      () => {
        expect(post).toHaveBeenCalled()
      },
      { timeout: 3000 },
    )
    expect(await screen.findByText("Failed to save answer.")).toBeTruthy()
    expect(await screen.findByText("Couldn't save")).toBeTruthy()
    expect(screen.queryByPlaceholderText("Saving...")).toBeNull()
    expect(screen.getByPlaceholderText("Type your response...")).toBeTruthy()
  })
})

describe("DraftQuestion late badge", () => {
  it("shows a Late badge on a question added while the loop was in progress", () => {
    renderQuestion()

    const badge = screen.getByText("Late")
    expect(badge.className).toContain("text-warning")
    expect(badge.className).toContain("bg-warning/10")
    expect(badge.className).not.toContain("text-info")
    expect(badge.className).not.toContain("bg-info/10")
    expect(screen.queryByText("Late Answer")).toBeNull()
  })

  it("hides the Late badge when the question was not added late", () => {
    renderQuestion({ addedLate: false })
    expect(screen.queryByText("Late")).toBeNull()
  })
})
