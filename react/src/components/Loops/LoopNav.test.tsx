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

import type { GroupLinked, MinimalLetter, UserLinked } from "../../client"
import { client } from "../../client/client.gen"
import LoopNav from "./LoopNav"

const adminUser = {
  email: "ada@example.com",
  name: "Ada",
  api_identifier: "usr_ada",
  admin: false,
  groups: [],
} satisfies UserLinked

const memberUser = {
  email: "bo@example.com",
  name: "Bo",
  api_identifier: "usr_bo",
  admin: false,
  groups: [],
} satisfies UserLinked

const group = {
  name: "Cloud Seed Group",
  api_identifier: "grp_seed",
  created_at: "2026-11-01T00:00:00.000Z",
  cycle_length: 30,
  members: [
    {
      email: adminUser.email,
      name: adminUser.name,
      api_identifier: adminUser.api_identifier,
      admin: false,
    },
    {
      email: memberUser.email,
      name: memberUser.name,
      api_identifier: memberUser.api_identifier,
      admin: false,
    },
  ],
  admin: {
    email: adminUser.email,
    name: adminUser.name,
    api_identifier: adminUser.api_identifier,
    admin: false,
  },
  default_questions: [],
} satisfies GroupLinked

const letterGroup = {
  name: group.name,
  api_identifier: group.api_identifier,
  created_at: group.created_at,
  cycle_length: group.cycle_length,
}

const loops: MinimalLetter[] = [
  {
    api_identifier: "lttr_sent",
    number: 1,
    status: "SENT",
    send_at: "2026-11-01T00:00:00.000Z",
    created_at: "2026-10-01T00:00:00.000Z",
    title: "Issue 1",
    letter_type: "CYCLIC",
    group: letterGroup,
    responders: [],
  },
]

const navigate = vi.fn()

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({
    invalidate: vi.fn(),
  }),
  useNavigate: () => navigate,
}))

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

function LoopNavHarness({
  loops: harnessLoops = loops,
  group: harnessGroup = group,
}: {
  loops?: MinimalLetter[]
  group?: GroupLinked
}) {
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
      <LoopNav loops={harnessLoops} group={harnessGroup} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("LoopNav", () => {
  it("shows Retry when /me fails and Start Next Loop after recovery", async () => {
    const getSpy = vi
      .spyOn(client, "get")
      .mockRejectedValueOnce(serverError("boom"))
      .mockResolvedValueOnce(ok(adminUser))

    render(<LoopNavHarness />)

    expect(await screen.findByText("Couldn't load your profile")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
    expect(
      screen.queryByRole("button", { name: /Start Next Loop/i }),
    ).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    await waitFor(() => {
      expect(screen.queryByText("Couldn't load your profile")).toBeNull()
    })
    expect(
      await screen.findByRole("button", { name: /Start Next Loop/i }),
    ).toBeTruthy()
    expect(getSpy.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  it("shows Start Next Loop for the group admin when /me succeeds", async () => {
    vi.spyOn(client, "get").mockResolvedValue(ok(adminUser))

    render(<LoopNavHarness />)

    expect(
      await screen.findByRole("button", { name: /Start Next Loop/i }),
    ).toBeTruthy()
    expect(screen.queryByText("Couldn't load your profile")).toBeNull()
  })

  it("hides Start Next Loop for non-admins even after /me succeeds", async () => {
    vi.spyOn(client, "get").mockResolvedValue(ok(memberUser))

    render(<LoopNavHarness />)

    await waitFor(() => {
      expect(screen.queryByText("Couldn't load your profile")).toBeNull()
    })
    expect(
      screen.queryByRole("button", { name: /Start Next Loop/i }),
    ).toBeNull()
  })

  it("disables Start Next Loop when an upcoming loop already exists", async () => {
    vi.spyOn(client, "get").mockResolvedValue(ok(adminUser))

    render(
      <LoopNavHarness
        loops={[
          ...loops,
          {
            api_identifier: "lttr_upcoming",
            number: 2,
            status: "UPCOMING",
            send_at: "2026-12-20T00:00:00.000Z",
            created_at: "2026-12-01T00:00:00.000Z",
            title: "Issue 2",
            letter_type: "CYCLIC",
            group: letterGroup,
            responders: [],
          },
        ]}
      />,
    )

    const button = await screen.findByRole("button", {
      name: /Upcoming loop scheduled/i,
    })
    expect((button as HTMLButtonElement).disabled).toBe(true)
  })
})
