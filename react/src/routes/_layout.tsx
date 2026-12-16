import { Outlet, createFileRoute, redirect } from "@tanstack/react-router"
import { useEffect } from "react"

import { listDashboardLettersLettersLettersDashboardGetOptions } from "../client/@tanstack/react-query.gen"
import { InboxBell } from "../components/Common/InboxBell"
import { KeyboardShortcuts } from "../components/Common/KeyboardShortcuts"
import { MeQueryErrorBanner } from "../components/Common/MeQueryErrorBanner"
import { PushOfferBanner } from "../components/Common/PushOffer"
import Sidebar from "../components/Common/Sidebar"
import UserMenu from "../components/Common/UserMenu"
import { currentUserQueryOptions, isMeAuthError } from "../hooks/meQuery"
import { useCurrentUserQuery } from "../hooks/useCurrentUserQuery"
import { subscribeToPush } from "../util/notifications"
import { pushOfferKind, readPushClientFacts } from "../util/pushOffer"

function redirectToLogin(location: {
  pathname: string
  searchStr: string
}): never {
  if (location.pathname !== "/login") {
    const hash = typeof window !== "undefined" ? window.location.hash : ""
    const currentPath = location.pathname + location.searchStr + hash
    throw redirect({
      to: "/login",
      search: {
        next: currentPath,
      },
    })
  }
  throw redirect({
    to: "/login",
  })
}

export const Route = createFileRoute("/_layout")({
  component: Layout,
  beforeLoad: async ({ context, location }): Promise<void> => {
    try {
      const user = await context.queryClient.ensureQueryData({
        ...currentUserQueryOptions(),
      })
      context.auth.user = user
      void context.queryClient.prefetchQuery({
        ...listDashboardLettersLettersLettersDashboardGetOptions(),
      })
    } catch (error) {
      if (isMeAuthError(error)) {
        redirectToLogin(location)
      }
    }
  },
})

function Layout() {
  // Follow /me so an identity swap (impersonation / login) re-runs the
  // effect below. Layout stays mounted across child routes, so getQueryData
  // alone would keep the previous user.
  const { currentUser, isError, isFetching, refetch } = useCurrentUserQuery()
  const userApiId = currentUser?.api_identifier

  useEffect(() => {
    if (!userApiId) {
      return
    }
    // Only refresh a subscription the browser already allowed. A normal
    // visit opts in from the banner or Settings, where the click can
    // request permission. This effect must not prompt on its own.
    if (pushOfferKind(readPushClientFacts()) !== "enabled") {
      return
    }
    const subscribe = () => {
      void subscribeToPush(userApiId)
    }
    if ("requestIdleCallback" in window) {
      const idleId = window.requestIdleCallback(subscribe)
      return () => window.cancelIdleCallback(idleId)
    }
    const timeoutId = setTimeout(subscribe, 0)
    return () => clearTimeout(timeoutId)
  }, [userApiId])

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar />
      <main className="flex-1 overflow-auto">
        {isError && (
          <MeQueryErrorBanner
            className="m-4 mb-0"
            onRetry={() => {
              void refetch()
            }}
            isRetrying={isFetching}
          />
        )}
        {userApiId && <PushOfferBanner userApiId={userApiId} />}
        <Outlet />
      </main>
      <div className="fixed top-1.5 right-2 z-40 md:top-4 md:right-[calc(4.25rem_+_var(--removed-body-scroll-bar-size,0px))]">
        <InboxBell />
      </div>
      <UserMenu />
      <KeyboardShortcuts />
    </div>
  )
}
