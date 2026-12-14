import { Loader2 } from "lucide-react"

import { Button } from "@/components/ui/button"

interface MeQueryErrorBannerProps {
  onRetry: () => void
  isRetrying: boolean
  /** Extra context under the title; omit for a title-only banner. */
  description?: string
  className?: string
}

/** Inline recovery when `/parties/me` fails and there is no cached user. */
export function MeQueryErrorBanner({
  onRetry,
  isRetrying,
  description,
  className = "mb-6",
}: MeQueryErrorBannerProps) {
  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 bg-destructive/10 p-4 ${className}`}
    >
      <div>
        <p className="text-sm font-semibold">Couldn't load your profile</p>
        {description ? (
          <p className="text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <Button
        type="button"
        variant="outline"
        onClick={onRetry}
        disabled={isRetrying}
      >
        {isRetrying ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Retrying...
          </>
        ) : (
          "Retry"
        )}
      </Button>
    </div>
  )
}
