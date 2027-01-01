import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import SidebarItems from "./SidebarItems"

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    className,
    to,
  }: {
    children: ReactNode
    className?: string
    to: string
  }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

afterEach(() => {
  cleanup()
})

describe("SidebarItems", () => {
  it("hides decorative nav icons from assistive tech", () => {
    render(<SidebarItems />)

    for (const name of ["Home", "Groups", "Search", "Settings"]) {
      const link = screen.getByRole("link", { name: new RegExp(name) })
      expect(link.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
        "true",
      )
    }
  })
})
