import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./dialog"

afterEach(() => {
  cleanup()
})

describe("DialogContent close icon", () => {
  it("marks the Close X decorative when sr-only text provides the name", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Example</DialogTitle>
            <DialogDescription>Body copy for the dialog.</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    )

    const close = screen.getByRole("button", { name: "Close" })
    expect(close.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
  })
})
