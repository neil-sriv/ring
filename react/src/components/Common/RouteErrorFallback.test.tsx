import {
  QueryClient,
  QueryClientProvider,
  useSuspenseQuery,
} from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { Suspense } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { RouteErrorFallback } from "./RouteErrorFallback"
import { RouteQueryErrorBoundary } from "./RouteQueryErrorBoundary"

afterEach(() => {
  cleanup()
})

describe("RouteErrorFallback", () => {
  it("renders the message and calls reset on Try again", () => {
    const resetErrorBoundary = vi.fn()
    render(
      <RouteErrorFallback
        error={new Error("boom")}
        resetErrorBoundary={resetErrorBoundary}
        title="Couldn't load groups"
      />,
    )

    expect(screen.getByText("Couldn't load groups")).toBeTruthy()
    expect(screen.getByText("boom")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(resetErrorBoundary).toHaveBeenCalledTimes(1)
  })
})

describe("RouteQueryErrorBoundary", () => {
  it("recovers after Try again clears the query error", async () => {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
      },
    })
    let shouldFail = true

    function FailingChild() {
      const { data } = useSuspenseQuery({
        queryKey: ["route-error-fallback-test"],
        queryFn: async () => {
          if (shouldFail) {
            throw new Error("groups unavailable")
          }
          return "ok"
        },
      })
      return <div>{data}</div>
    }

    render(
      <QueryClientProvider client={queryClient}>
        <RouteQueryErrorBoundary title="Couldn't load groups">
          <Suspense fallback={<div>Loading...</div>}>
            <FailingChild />
          </Suspense>
        </RouteQueryErrorBoundary>
      </QueryClientProvider>,
    )

    expect(await screen.findByText("Couldn't load groups")).toBeTruthy()
    expect(screen.getByText("groups unavailable")).toBeTruthy()

    shouldFail = false
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))

    expect(await screen.findByText("ok")).toBeTruthy()
  })
})
