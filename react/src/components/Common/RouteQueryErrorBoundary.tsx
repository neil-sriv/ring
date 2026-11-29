import { QueryErrorResetBoundary } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { ErrorBoundary } from "react-error-boundary"

import { RouteErrorFallback } from "./RouteErrorFallback"

interface RouteQueryErrorBoundaryProps {
  children: ReactNode
  title?: string
  /** Optional wrapper around the fallback (e.g. page padding). */
  fallbackWrapperClassName?: string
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
}: RouteQueryErrorBoundaryProps) {
  return (
    <QueryErrorResetBoundary>
      {({ reset }) => (
        <ErrorBoundary
          onReset={reset}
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
