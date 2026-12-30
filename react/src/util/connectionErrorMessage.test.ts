import { AxiosError, type AxiosResponse } from "axios"
import { describe, expect, it } from "vitest"

import { connectionErrorMessage } from "./misc"

describe("connectionErrorMessage", () => {
  it("returns null for non-Axios errors", () => {
    expect(connectionErrorMessage(new Error("boom"))).toBeNull()
  })

  it("returns null when the server responded", () => {
    const error = new AxiosError("Request failed with status code 500")
    error.response = {
      data: { detail: "server exploded" },
      status: 500,
      statusText: "Internal Server Error",
      headers: {},
      config: {},
    } as AxiosResponse
    expect(connectionErrorMessage(error)).toBeNull()
  })

  it("returns a timeout message for ECONNABORTED with no response", () => {
    const error = new AxiosError(
      "timeout of 8000ms exceeded",
      AxiosError.ECONNABORTED,
    )
    expect(connectionErrorMessage(error)).toBe(
      "Request timed out. Please try again.",
    )
  })

  it("returns a connection message for other no-response failures", () => {
    const error = new AxiosError("Network Error", AxiosError.ERR_NETWORK)
    expect(connectionErrorMessage(error)).toBe(
      "Couldn't connect. Check your connection and try again.",
    )
  })
})
