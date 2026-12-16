import { AxiosError, type AxiosResponse } from "axios"
import { describe, expect, it } from "vitest"

import {
  isMeAuthError,
  meQueryRetryDelay,
  shouldRetryMeQuery,
} from "./meQuery"

function httpError(status: number) {
  const error = new AxiosError(`Request failed with status code ${status}`)
  error.response = {
    data: {},
    status,
    statusText: "Error",
    headers: {},
    config: {},
  } as AxiosResponse
  return error
}

describe("meQuery retry policy", () => {
  it("does not retry 401 or 403", () => {
    expect(shouldRetryMeQuery(0, httpError(401))).toBe(false)
    expect(shouldRetryMeQuery(0, httpError(403))).toBe(false)
    expect(isMeAuthError(httpError(401))).toBe(true)
    expect(isMeAuthError(httpError(403))).toBe(true)
  })

  it("retries network and 5xx errors with backoff, then stops", () => {
    const network = new AxiosError("Network Error", AxiosError.ERR_NETWORK)
    expect(shouldRetryMeQuery(0, network)).toBe(true)
    expect(shouldRetryMeQuery(2, httpError(500))).toBe(true)
    expect(shouldRetryMeQuery(3, httpError(500))).toBe(false)
    expect(meQueryRetryDelay(0)).toBe(1000)
    expect(meQueryRetryDelay(3)).toBe(8000)
    expect(isMeAuthError(network)).toBe(false)
  })
})
