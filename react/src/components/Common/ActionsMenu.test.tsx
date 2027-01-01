import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { GroupLinked, UserLinked } from "../../client"
import { readUserMePartiesMeGetQueryKey } from "../../client/@tanstack/react-query.gen"
import ActionsMenu from "./ActionsMenu"

const navigate = vi.fn()

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
}))

const me = {
  email: "ada@example.com",
  name: "Ada Lovelace",
  api_identifier: "usr_ada",
  admin: false,
  groups: [],
} satisfies UserLinked

const group = {
  name: "Cloud Seed Group",
  api_identifier: "grp_seed",
  created_at: "2026-11-22T00:00:00.000Z",
  cycle_length: 30,
  members: [
    {
      email: me.email,
      name: me.name,
      api_identifier: me.api_identifier,
      admin: me.admin,
    },
  ],
  admin: {
    email: me.email,
    name: me.name,
    api_identifier: me.api_identifier,
    admin: me.admin,
  },
  default_questions: [],
} satisfies GroupLinked

const otherUser = {
  email: "grace@example.com",
  name: "Grace Hopper",
  api_identifier: "usr_grace",
  admin: false,
  groups: [],
} satisfies UserLinked

function ActionsHarness({
  type,
  value,
}: {
  type: string
  value: GroupLinked | UserLinked
}) {
  const [queryClient] = useState(() => {
    const qc = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    qc.setQueryData(readUserMePartiesMeGetQueryKey(), me)
    return qc
  })
  return (
    <QueryClientProvider client={queryClient}>
      <ActionsMenu type={type} value={value} />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  navigate.mockReset()
  vi.restoreAllMocks()
})

describe("ActionsMenu", () => {
  it("labels the group trigger for assistive tech", () => {
    render(<ActionsHarness type="Group" value={group} />)

    const trigger = screen.getByRole("button", { name: "Group actions" })
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu")
    expect(trigger.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    )
  })

  it("labels the user trigger for assistive tech", () => {
    render(<ActionsHarness type="User" value={otherUser} />)

    const trigger = screen.getByRole("button", { name: "User actions" })
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu")
    expect(trigger.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    )
  })

  it("hides decorative icons inside open group menu items", async () => {
    render(<ActionsHarness type="Group" value={group} />)

    const trigger = screen.getByRole("button", { name: "Group actions" })
    // jsdom click/pointerdown does not open Radix DropdownMenu; Enter does.
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "Enter", code: "Enter", charCode: 13 })
    fireEvent.keyUp(trigger, { key: "Enter", code: "Enter", charCode: 13 })

    const edit = await screen.findByRole("menuitem", { name: "Edit Group" })
    const addMembers = screen.getByRole("menuitem", { name: "Add Members" })
    const settings = screen.getByRole("menuitem", { name: "Settings" })

    expect(edit.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
    expect(addMembers.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    )
    expect(settings.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    )
  })
})
