import { QueryErrorResetBoundary } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { ErrorBoundary } from "react-error-boundary"

import { RouteErrorFallback } from "./RouteErrorFallback"

interface RouteQueryErrorBoundaryProps {
  children: ReactNode
  title?: string
  /** Optional wrapper around the fallback (e.g. page padding). */
  fallbackWrapperClassName?: string
  /**
   * When these values change, drop the error fallback and remount children.
   * A key on a Suspense child only remounts while the boundary is not
   * already showing the fallback, so param-driven routes must pass the
   * route param here (e.g. `$groupId`, `$loopId`).
   */
  resetKeys?: unknown[]
}

/**
 * ErrorBoundary + QueryErrorResetBoundary so "Try again" clears TanStack
 * Query's error state before remounting Suspense children. Without the
 * query reset, useSuspenseQuery rethrows the cached failure immediately.
 */
export function RouteQueryErrorBoundary({
  children,
  title,
  fallbackWrapperClassName,
  resetKeys,
}: RouteQueryErrorBoundaryProps) {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary
          onReset={reset}
          resetKeys={resetKeys}
          fallbackRender={({ error, resetErrorBoundary }) => {
            const fallback = (
              <RouteErrorFallback
                error={error}
                resetErrorBoundary={resetErrorBoundary}
                title={title}
              />
            )
            if (!fallbackWrapperClassName) {
              return fallback
            }
            return <div className={fallbackWrapperClassName}>{fallback}</div>
          }}
        >
          {children}
        </ErrorBoundary>
      )}
    </QueryErrorResetBoundary>
  )
}
