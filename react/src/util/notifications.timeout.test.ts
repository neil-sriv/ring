import { afterEach, describe, expect, it, vi } from "vitest"

import { client } from "../client/client.gen"
import { subscribeToPush } from "./notifications"
import { REQUEST_TIMEOUT_MS } from "./requestTimeout"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("subscribeToPush timeout", () => {
  it("posts the subscription with a finite request timeout", async () => {
    vi.stubGlobal("Notification", {
      requestPermission: vi.fn().mockResolvedValue("granted"),
      permission: "granted",
    })

    const subscription = {
      toJSON: () => ({
        endpoint: "https://push.example/sub",
        keys: { p256dh: "p", auth: "a" },
      }),
    }
    const registration = {
      pushManager: {
        getSubscription: vi.fn().mockResolvedValue(null),
        subscribe: vi.fn().mockResolvedValue(subscription),
      },
    }
    vi.stubGlobal("navigator", {
      serviceWorker: {
        getRegistration: vi.fn().mockResolvedValue(registration),
        ready: Promise.resolve(registration),
      },
      userAgent: "Mozilla/5.0",
    })
    vi.stubGlobal("window", {
      ...window,
      PushManager: function PushManager() {},
      Notification: { permission: "granted" },
      isSecureContext: true,
      matchMedia: () => ({ matches: false }),
    })

    const post = vi.spyOn(client, "post").mockResolvedValue({
      data: undefined,
      status: 200,
      statusText: "OK",
      headers: {},
      config: {},
    } as Awaited<ReturnType<typeof client.post>>)

    const result = await subscribeToPush("usr_test")
    expect(result).toEqual({ ok: true })

    const call = post.mock.calls[0]?.[0] as {
      timeout?: number
      url?: string
    }
    expect(call.timeout).toBe(REQUEST_TIMEOUT_MS)
    expect(call.url).toBe("/notifications/subscription")
  })
})
