import { Button } from "@/components/ui/button"
import { useMutation } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useRef } from "react"

import { saveLetterTracksToSpotifyLibrarySpotifyLettersLetterApiIdLibraryPostMutation } from "@/client/@tanstack/react-query.gen"
import useCustomToast from "@/hooks/useCustomToast"
import { useSubmitOnce } from "@/hooks/useSubmitOnce"
import {
  SpotifyStatusLoadError,
  SpotifyUnavailableMessage,
} from "./SpotifyStatusUi"
import {
  axiosDetail,
  axiosStatus,
  spotifyErrorMessage,
  useSpotifyAccount,
} from "./useSpotifyAccount"

// Library save talks to Spotify; bound below nginx's ~300s proxy_read_timeout.
const SAVE_SPOTIFY_LIBRARY_TIMEOUT_MS = 60_000

interface AddSongsToSpotifyProps {
  loopApiId: string
  spotify?: string
  spotifyAction?: string
  spotifyError?: string
}

export function AddSongsToSpotify({
  loopApiId,
  spotify,
  spotifyAction,
  spotifyError,
}: AddSongsToSpotifyProps) {
  const navigate = useNavigate()
  const showToast = useCustomToast()
  const { statusQuery, startLink, isStartingLink } = useSpotifyAccount()
  const submitOnce = useSubmitOnce()
  const handledReturn = useRef(false)
  const save = useMutation({
    ...saveLetterTracksToSpotifyLibrarySpotifyLettersLetterApiIdLibraryPostMutation(),
    onSuccess: (data) => {
      if (data.saved_count === 0) {
        showToast("Spotify", "This letter has no Spotify tracks.", "success")
        return
      }
      const noun = data.saved_count === 1 ? "song" : "songs"
      showToast(
        "Spotify",
        `Saved ${data.saved_count} ${noun} to your Spotify library.`,
        "success",
      )
    },
    onError: (err) => {
      if (
        axiosStatus(err) === 409 &&
        axiosDetail(err) === "spotify_not_linked"
      ) {
        void startLink(`/loops/${loopApiId}?spotify_action=save`)
        return
      }
      showToast(
        "Couldn't save songs to Spotify",
        spotifyErrorMessage(err),
        "error",
      )
    },
  })

  useEffect(() => {
    if (handledReturn.current || !spotify) {
      return
    }
    handledReturn.current = true
    void navigate({
      to: "/loops/$loopId",
      params: { loopId: loopApiId },
      search: {},
      replace: true,
    })
    if (spotify === "error") {
      showToast(
        "Couldn't link Spotify",
        spotifyError === "access_denied"
          ? "Spotify linking was canceled."
          : "Spotify linking failed.",
        "error",
      )
      return
    }
    if (spotify === "linked" && spotifyAction === "save") {
      void submitOnce.run(async () => {
        try {
          await save.mutateAsync({
            path: { letter_api_id: loopApiId },
            timeout: SAVE_SPOTIFY_LIBRARY_TIMEOUT_MS,
          })
        } catch {
          // onError already toasts or starts linking
        }
      })
    }
  }, [
    loopApiId,
    navigate,
    save,
    showToast,
    submitOnce.run,
    spotify,
    spotifyAction,
    spotifyError,
  ])

  if (statusQuery.isLoading && !statusQuery.data) {
    return null
  }
  // Keep Retry visible across an in-flight refetch (button shows Retrying…).
  // Without this, a failed status GET looks like "no Spotify app configured".
  if (statusQuery.isError && !statusQuery.data) {
    return (
      <SpotifyStatusLoadError
        onRetry={() => {
          void statusQuery.refetch()
        }}
        isRetrying={statusQuery.isFetching}
      />
    )
  }
  if (!statusQuery.data?.configured) {
    return <SpotifyUnavailableMessage />
  }

  const pending = isStartingLink || save.isPending || submitOnce.pending

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={pending}
        onClick={() => {
          if (!statusQuery.data?.linked) {
            void startLink(`/loops/${loopApiId}?spotify_action=save`)
            return
          }
          void submitOnce.run(async () => {
            try {
              await save.mutateAsync({
                path: { letter_api_id: loopApiId },
                timeout: SAVE_SPOTIFY_LIBRARY_TIMEOUT_MS,
              })
            } catch {
              // onError already toasts or starts linking
            }
          })
        }}
      >
        Add these songs to your Spotify account
      </Button>
    </div>
  )
}
