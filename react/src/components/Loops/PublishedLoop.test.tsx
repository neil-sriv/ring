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
import { afterEach, describe, expect, it, vi } from "vitest"

import type { PublicLetter, UserLinked } from "../../client"
import { client } from "../../client/client.gen"
import PublishedLoop from "./PublishedLoop"

const meUser = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
  groups: [],
} satisfies UserLinked

function person(name: string, id: string) {
  return {
    email: `${id}@example.com`,
    name,
    api_identifier: id,
    admin: false,
  }
}

const publishedLoop = {
  api_identifier: "lttr_published",
  number: 1,
  status: "SENT",
  send_at: "2026-12-01T00:00:00.000Z",
  created_at: "2026-11-01T00:00:00.000Z",
  title: "Sent issue",
  letter_type: "CYCLIC",
  group: {
    name: "Cloud Seed Group",
    api_identifier: "grp_seed",
    created_at: "2026-11-01T00:00:00.000Z",
    cycle_length: 30,
    min_responder_ratio: null,
    min_responders: null,
  },
  questions: [
    {
      question_text: "What did you forget?",
      api_identifier: "qstn_1",
      created_at: "2026-11-01T00:00:00.000Z",
      position: 0,
      added_late: false,
      author: person("Ada", "usr_ada"),
      responses: [
        {
          response_text: "Keys.",
          api_identifier: "resp_1",
          created_at: "2026-11-02T00:00:00.000Z",
          participant: person("Bo", "usr_bo"),
          images: [],
        },
      ],
    },
  ],
  responders: [person("Bo", "usr_bo")],
  participants: [person("Ada", "usr_ada"), person("Bo", "usr_bo")],
} satisfies PublicLetter

function ok<T>(data: T) {
  return {
    data,
    status: 200,
    statusText: "OK",
    headers: {},
    config: {},
  } as AxiosResponse<T>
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

function PublishedLoopHarness({ loop }: { loop: PublicLetter }) {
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
      <PublishedLoop loop={loop} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("PublishedLoop", () => {
  it("keeps the letter readable and shows Retry when /me fails", async () => {
    vi.spyOn(client, "get").mockRejectedValue(serverError("boom"))

    render(<PublishedLoopHarness loop={publishedLoop} />)

    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
    expect(screen.getByText("All Questions and Responses")).toBeTruthy()
    expect(screen.getByText("What did you forget?")).toBeTruthy()
    expect(screen.getByText("Keys.")).toBeTruthy()
    expect(screen.queryByText("Loading...")).toBeNull()
    expect(screen.queryByText("Late Answers Available")).toBeNull()
  })

  it("recovers late answers after Retry succeeds", async () => {
    const getSpy = vi
      .spyOn(client, "get")
      .mockRejectedValueOnce(serverError("boom"))
      .mockResolvedValueOnce(ok(meUser))

    render(<PublishedLoopHarness loop={publishedLoop} />)

    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    await waitFor(() => {
      expect(screen.queryByText("Couldn't load your profile")).toBeNull()
    })
    expect(await screen.findByText("Late Answers Available")).toBeTruthy()
    expect(screen.getByText("All Questions and Responses")).toBeTruthy()
    expect(getSpy.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it("shows Late Answers when /me succeeds without failing first", async () => {
    vi.spyOn(client, "get").mockResolvedValue(ok(meUser))

    render(<PublishedLoopHarness loop={publishedLoop} />)

    expect(await screen.findByText("Late Answers Available")).toBeTruthy()
    expect(screen.getByText("All Questions and Responses")).toBeTruthy()
    expect(screen.queryByText("Couldn't load your profile")).toBeNull()
  })
})
