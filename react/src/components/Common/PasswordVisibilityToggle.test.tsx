import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { PasswordVisibilityToggle } from "./PasswordVisibilityToggle"

afterEach(() => {
  cleanup()
})

describe("PasswordVisibilityToggle", () => {
  it("exposes show/hide labels and pressed state for assistive tech", () => {
    const onToggle = vi.fn()
    const { rerender } = render(
      <PasswordVisibilityToggle
        visible={false}
        onToggle={onToggle}
        controlsId="password"
      />,
    )

    const showButton = screen.getByRole("button", { name: "Show password" })
    expect(showButton.getAttribute("aria-pressed")).toBe("false")
    expect(showButton.getAttribute("aria-controls")).toBe("password")

    fireEvent.click(showButton)
    expect(onToggle).toHaveBeenCalledTimes(1)

    rerender(
      <PasswordVisibilityToggle
        visible={true}
        onToggle={onToggle}
        controlsId="password"
      />,
    )

    const hideButton = screen.getByRole("button", { name: "Hide password" })
    expect(hideButton.getAttribute("aria-pressed")).toBe("true")
  })

  it("does not toggle when disabled", () => {
    const onToggle = vi.fn()
    render(
      <PasswordVisibilityToggle
        visible={false}
        onToggle={onToggle}
        disabled
        controlsId="password"
      />,
    )

    fireEvent.click(screen.getByRole("button", { name: "Show password" }))
    expect(onToggle).not.toHaveBeenCalled()
  })
})
