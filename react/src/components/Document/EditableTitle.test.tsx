import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { EditableTitle } from "./EditableTitle"

const showToast = vi.fn()

vi.mock("../../hooks/useCustomToast", () => ({
  default: () => showToast,
}))

afterEach(() => {
  cleanup()
  showToast.mockReset()
})

describe("EditableTitle", () => {
  it("labels the title control and edit input for assistive tech", async () => {
    const onTitleChange = vi.fn().mockResolvedValue(undefined)
    render(<EditableTitle title="Notes" onTitleChange={onTitleChange} />)

    const titleButton = screen.getByRole("button", {
      name: "Edit document title: Notes",
    })
    fireEvent.click(titleButton)

    const input = screen.getByRole("textbox", { name: "Edit document title" })
    expect(input).toBeTruthy()
    fireEvent.change(input, { target: { value: "Updated notes" } })
    fireEvent.blur(input)

    await waitFor(() => {
      expect(onTitleChange).toHaveBeenCalledWith("Updated notes")
    })
  })

  it("toasts Couldn't update title when rename fails", async () => {
    const onTitleChange = vi
      .fn()
      .mockRejectedValue({ response: { data: { detail: "boom" } } })
    render(<EditableTitle title="Notes" onTitleChange={onTitleChange} />)

    fireEvent.click(
      screen.getByRole("button", { name: "Edit document title: Notes" }),
    )
    const input = screen.getByRole("textbox", { name: "Edit document title" })
    fireEvent.change(input, { target: { value: "Broken" } })
    fireEvent.blur(input)

    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Couldn't update title",
        "boom",
        "error",
      )
    })
  })
})
