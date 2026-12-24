import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import type { Image, PublicQuestion, UserUnlinked } from "../../client"
import PublishedQuestion from "./PublishedQuestion"

function person(name: string, id: string): UserUnlinked {
  return {
    email: `${id}@example.com`,
    name,
    api_identifier: id,
    admin: false,
  }
}

function photo(id: string): Image {
  return {
    s3_url: `photos/${id}.jpg`,
    media_type: "image",
  }
}

function question(addedLate: boolean, images: Image[] = []): PublicQuestion {
  return {
    question_text: "What did you forget?",
    api_identifier: "q_late",
    created_at: "2026-11-10T00:00:00.000Z",
    position: 0,
    added_late: addedLate,
    author: person("Ada", "usr_ada"),
    responses: [
      {
        response_text: "This, after send.",
        api_identifier: "resp_1",
        created_at: "2026-11-12T00:00:00.000Z",
        participant: person("Bo", "usr_bo"),
        images,
      },
    ],
  }
}

function renderQuestion(addedLate: boolean, images: Image[] = []) {
  return render(
    <PublishedQuestion
      question={question(addedLate, images)}
      letterSendAt="2026-11-01T00:00:00.000Z"
    />,
  )
}

afterEach(() => {
  cleanup()
})

describe("PublishedQuestion late badge", () => {
  it("shows a Late badge that does not look like Late Answer", () => {
    renderQuestion(true)

    const lateQuestion = screen.getByText("Late")
    const lateAnswer = screen.getByText("Late Answer")
    expect(lateQuestion.className).toContain("text-warning")
    expect(lateQuestion.className).toContain("bg-warning/10")
    expect(lateQuestion.className).not.toContain("text-info")
    expect(lateQuestion.className).not.toContain("bg-info/10")
    expect(lateAnswer.className).toContain("text-info")
    expect(lateAnswer.className).toContain("bg-info/10")
    expect(lateAnswer.className).not.toContain("text-warning")
    expect(lateAnswer.className).not.toContain("bg-warning/10")
  })

  it("hides the Late badge when the question was not added late", () => {
    renderQuestion(false)

    expect(screen.queryByText("Late")).toBeNull()
    expect(screen.getByText("Late Answer")).toBeTruthy()
  })
})

describe("PublishedQuestion lightbox icons", () => {
  it("marks lightbox chevrons and Close X decorative", () => {
    renderQuestion(false, [photo("a"), photo("b")])

    fireEvent.click(
      screen.getAllByRole("button", {
        name: "View image from Bo full screen",
      })[0],
    )

    const previous = screen.getByRole("button", { name: "Previous image" })
    const next = screen.getByRole("button", { name: "Next image" })
    const close = screen.getByRole("button", { name: "Close" })
    expect(previous.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
      "true",
    )
    expect(next.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
    expect(close.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true")
  })
})
