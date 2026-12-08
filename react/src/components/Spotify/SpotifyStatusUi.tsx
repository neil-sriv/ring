import { Loader2 } from "lucide-react"

import { Button } from "@/components/ui/button"

export function SpotifyUnavailableMessage() {
  return (
    <p className="text-sm text-muted-foreground">
      Spotify linking is unavailable. This server has no Spotify app configured.
    </p>
  )
}

interface SpotifyStatusLoadErrorProps {
  onRetry: () => void
  isRetrying: boolean
}

/** Shown when /spotify/status fails before we know whether Spotify is configured. */
export function SpotifyStatusLoadError({
  onRetry,
  isRetrying,
}: SpotifyStatusLoadErrorProps) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="text-sm text-destructive">Couldn't load Spotify status.</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-7"
        onClick={onRetry}
        disabled={isRetrying}
      >
        {isRetrying ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Retrying...
          </>
        ) : (
          "Retry"
        )}
      </Button>
    </div>
  )
}
