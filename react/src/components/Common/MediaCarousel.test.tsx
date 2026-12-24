import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import { MediaCarousel } from "./MediaCarousel"

afterEach(() => {
  cleanup()
})

describe("MediaCarousel", () => {
  it("marks nav chevrons decorative when labels are on the buttons", () => {
    render(
      <MediaCarousel
        items={[
          { id: "a", render: () => <span>one</span> },
          { id: "b", render: () => <span>two</span> },
        ]}
      />,
    )

    const previous = screen.getByRole("button", { name: "Previous media" })
    const next = screen.getByRole("button", { name: "Next media" })
    expect(previous.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    )
    expect(next.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
  })
})
