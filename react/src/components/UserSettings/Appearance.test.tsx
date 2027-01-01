import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import Appearance from "./Appearance"

afterEach(() => {
  cleanup()
  document.documentElement.classList.remove("dark")
  localStorage.removeItem("theme")
})

describe("Appearance", () => {
  it("hides decorative theme icons from assistive tech", () => {
    render(<Appearance />)

    const light = screen.getByRole("button", { name: "Light" })
    const dark = screen.getByRole("button", { name: "Dark" })

    expect(light.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
    expect(dark.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
  })

  it("toggles dark class and persists the chosen theme", () => {
    render(<Appearance />)

    const dark = screen.getByRole("button", { name: "Dark" })
    fireEvent.click(dark)

    expect(dark.getAttribute("aria-pressed")).toBe("true")
    expect(document.documentElement.classList.contains("dark")).toBe(true)
    expect(localStorage.getItem("theme")).toBe("dark")

    const light = screen.getByRole("button", { name: "Light" })
    fireEvent.click(light)

    expect(light.getAttribute("aria-pressed")).toBe("true")
    expect(document.documentElement.classList.contains("dark")).toBe(false)
    expect(localStorage.getItem("theme")).toBe("light")
  })
})
