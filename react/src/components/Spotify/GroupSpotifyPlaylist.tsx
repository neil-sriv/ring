import { Button } from "@/components/ui/button"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ExternalLink, Loader2 } from "lucide-react"
import { useEffect, useRef } from "react"

import type { SpotifyPlaylistResponse } from "@/client"
import {
  ensureGroupSpotifyPlaylistSpotifyGroupsGroupApiIdPlaylistPostMutation,
  readGroupSpotifyPlaylistSpotifyGroupsGroupApiIdPlaylistGetOptions,
  readGroupSpotifyPlaylistSpotifyGroupsGroupApiIdPlaylistGetQueryKey,
} from "@/client/@tanstack/react-query.gen"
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

// Playlist ensure talks to Spotify; bound below nginx's ~300s proxy_read_timeout.
const ENSURE_SPOTIFY_PLAYLIST_TIMEOUT_MS = 60_000

interface GroupSpotifyPlaylistProps {
  groupId: string
  groupName: string
  offset?: number
  limit?: number
  spotify?: string
  spotifyAction?: string
  spotifyError?: string
}

export function GroupSpotifyPlaylist({
  groupId,
  groupName,
  offset,
  limit,
  spotify,
  spotifyAction,
  spotifyError,
}: GroupSpotifyPlaylistProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const showToast = useCustomToast()
  const { statusQuery, startLink, isStartingLink } = useSpotifyAccount()
  const submitOnce = useSubmitOnce()
  const handledReturn = useRef(false)
  const linked = Boolean(statusQuery.data?.linked)
  const configured = Boolean(statusQuery.data?.configured)
  const playlistQuery = useQuery({
    ...readGroupSpotifyPlaylistSpotifyGroupsGroupApiIdPlaylistGetOptions({
      path: { group_api_id: groupId },
    }),
    enabled: configured && linked,
    retry: false,
  })
  const ensure = useMutation({
    ...ensureGroupSpotifyPlaylistSpotifyGroupsGroupApiIdPlaylistPostMutation(),
    onSuccess: (data) => {
      queryClient.setQueryData(
        readGroupSpotifyPlaylistSpotifyGroupsGroupApiIdPlaylistGetQueryKey({
          path: { group_api_id: groupId },
        }),
        data,
      )
      showToast(
        "Spotify",
        "Playlist updated in your Spotify account.",
        "success",
      )
    },
    onError: (err) => {
      if (
        axiosStatus(err) === 409 &&
        axiosDetail(err) === "spotify_not_linked"
      ) {
        void startLink(returnTo(groupId))
        return
      }
      showToast(
        "Couldn't update Spotify playlist",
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
      to: "/groups/$groupId/loops",
      params: { groupId },
      search: { offset, limit },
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
    if (spotify === "linked" && spotifyAction === "playlist") {
      void submitOnce.run(async () => {
        try {
          await ensure.mutateAsync({
            path: { group_api_id: groupId },
            timeout: ENSURE_SPOTIFY_PLAYLIST_TIMEOUT_MS,
          })
        } catch {
          // onError already toasts or starts linking
        }
      })
    }
  }, [
    ensure,
    groupId,
    submitOnce.run,
    limit,
    navigate,
    offset,
    showToast,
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
  if (!configured) {
    return <SpotifyUnavailableMessage />
  }

  const playlist =
    ensure.data ?? (playlistQuery.data as SpotifyPlaylistResponse | undefined)
  const missingPlaylist =
    axiosStatus(playlistQuery.error) === 404 ||
    axiosDetail(playlistQuery.error) === "no_spotify_playlist"
  const pending = isStartingLink || ensure.isPending || submitOnce.pending
  // Keep Retry visible across an in-flight refetch (button shows Retrying…).
  const showPlaylistRetry =
    playlistQuery.isError && !missingPlaylist && !playlist

  function syncOrLink() {
    if (!linked) {
      void startLink(returnTo(groupId))
      return
    }
    void submitOnce.run(async () => {
      try {
        await ensure.mutateAsync({
          path: { group_api_id: groupId },
          timeout: ENSURE_SPOTIFY_PLAYLIST_TIMEOUT_MS,
        })
      } catch {
        // onError already toasts or starts linking
      }
    })
  }

  return (
    <div className="mt-3 flex flex-col items-start gap-2">
      {playlist ? (
        <a
          href={playlist.playlist_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          {groupName} on Spotify
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={syncOrLink}
      >
        {playlist
          ? "Update Spotify playlist"
          : "Add this group's songs to your Spotify"}
      </Button>
      {showPlaylistRetry ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-destructive">
            Couldn't load the Spotify playlist.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7"
            onClick={() => {
              void playlistQuery.refetch()
            }}
            disabled={playlistQuery.isFetching}
          >
            {playlistQuery.isFetching ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Retrying...
              </>
            ) : (
              "Retry"
            )}
          </Button>
        </div>
      ) : null}
    </div>
  )
}

function returnTo(groupId: string) {
  return `/groups/${groupId}/loops?spotify_action=playlist`
}
