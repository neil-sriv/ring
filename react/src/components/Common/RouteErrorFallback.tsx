import { Button } from "@/components/ui/button"
import { AlertTriangle } from "lucide-react"

interface RouteErrorFallbackProps {
  error: unknown
  resetErrorBoundary: () => void
  /** Optional short title above the message. */
  title?: string
  className?: string
}

/**
 * Shared recovery UI for route-level ErrorBoundaries around Suspense
 * queries. Without a reset control, a failed useSuspenseQuery leaves the
 * user stuck until a full page reload.
 */
export function RouteErrorFallback({
  error,
  resetErrorBoundary,
  title = "Something went wrong",
  className,
}: RouteErrorFallbackProps) {
  const message =
    error instanceof Error && error.message
      ? error.message
      : "Please try again."

  return (
    <div
      className={
        className ??
        "flex flex-col items-center rounded-lg border border-dashed px-6 py-12 text-center"
      }
    >
      <AlertTriangle
        className="h-8 w-8 text-muted-foreground/60"
        strokeWidth={1.5}
        aria-hidden
      />
      <h3 className="mt-4 font-display text-lg font-medium">{title}</h3>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{message}</p>
      <Button
        variant="outline"
        size="sm"
        className="mt-6"
        onClick={resetErrorBoundary}
      >
        Try again
      </Button>
    </div>
  )
}
