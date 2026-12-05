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

import type { VersionResponse } from "../../client"
import { client } from "../../client/client.gen"
import type { BuildVersion } from "../../util/buildVersion"
import * as buildVersion from "../../util/buildVersion"
import BuildInfo from "./BuildInfo"

const frontendStamp = {
  sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  short_sha: "aaaaaaa",
  branch: "dev",
  built_at: "2026-12-05T12:00:00Z",
  source: "git",
  build_uuid: null,
} satisfies BuildVersion

const apiVersion = {
  hostname: "ring-api",
  git: {
    sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    short_sha: "bbbbbbb",
    branch: "dev",
    committed_at: "2026-12-05T11:00:00Z",
    subject: "api tip",
    dirty: false,
  },
  image_build: {
    sha: null,
    short_sha: null,
    branch: null,
    committed_at: null,
    subject: null,
    dirty: null,
  },
  docker: {
    available: false,
    error: null,
    containers: [],
  },
} satisfies VersionResponse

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

function BuildInfoHarness() {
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
      <BuildInfo />
    </QueryClientProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("BuildInfo", () => {
  it("shows Retry after the API version fails and recovers on click", async () => {
    vi.spyOn(buildVersion, "fetchBuildVersion").mockResolvedValue(frontendStamp)

    let versionCalls = 0
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/version")) {
        versionCalls += 1
        if (versionCalls === 1) {
          throw serverError("version down")
        }
        return ok(apiVersion)
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    render(<BuildInfoHarness />)

    expect(
      await screen.findByText("Request failed with status code 500"),
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
    expect(screen.getByText("aaaaaaa")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    expect(await screen.findByText("bbbbbbb")).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    })
    expect(screen.queryByText("Request failed with status code 500")).toBeNull()
  })

  it("shows Retry after the frontend stamp fails and recovers on click", async () => {
    let stampCalls = 0
    vi.spyOn(buildVersion, "fetchBuildVersion").mockImplementation(async () => {
      stampCalls += 1
      if (stampCalls === 1) {
        throw new Error("no version stamp on this deploy")
      }
      return frontendStamp
    })
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/version")) {
        return ok(apiVersion)
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    render(<BuildInfoHarness />)

    expect(
      await screen.findByText("no version stamp on this deploy"),
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
    expect(screen.getByText("bbbbbbb")).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Retry" }))

    expect(await screen.findByText("aaaaaaa")).toBeTruthy()
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    })
    expect(screen.queryByText("no version stamp on this deploy")).toBeNull()
  })

  it("does not show Retry when both halves load", async () => {
    vi.spyOn(buildVersion, "fetchBuildVersion").mockResolvedValue(frontendStamp)
    vi.spyOn(client, "get").mockImplementation((async (options) => {
      const request = options as { url?: string }
      const url = request.url ?? ""
      if (url.includes("/version")) {
        return ok(apiVersion)
      }
      throw new Error(`unexpected GET ${url}`)
    }) as typeof client.get)

    render(<BuildInfoHarness />)

    expect(await screen.findByText("aaaaaaa")).toBeTruthy()
    expect(await screen.findByText("bbbbbbb")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
  })
})
