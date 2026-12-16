import { Button } from "@/components/ui/button"
import { useSuspenseQuery } from "@tanstack/react-query"
import { Link, createFileRoute } from "@tanstack/react-router"
import { Suspense, useState } from "react"
import type { PublicLetter } from "../../../client"
import {
  readGroupPartiesGroupGroupApiIdGetOptions,
  readLetterLettersLetterLetterApiIdGetOptions,
} from "../../../client/@tanstack/react-query.gen"
import { MeQueryErrorBanner } from "../../../components/Common/MeQueryErrorBanner"
import { RouteQueryErrorBoundary } from "../../../components/Common/RouteQueryErrorBoundary"
import DraftLoop from "../../../components/Loops/DraftLoop"
import EditLetter from "../../../components/Loops/EditLoop"
import { LoopQuestionActions } from "../../../components/Loops/LoopQuestionActions"
import { LoopReplyTracker } from "../../../components/Loops/LoopReplyTracker"
import PublishedLoop from "../../../components/Loops/PublishedLoop"
import { SendLetterNow } from "../../../components/Loops/SendLetterNow"
import { AddSongsToSpotify } from "../../../components/Spotify/AddSongsToSpotify"
import { useCurrentUserQuery } from "../../../hooks/useCurrentUserQuery"

type IssueLoaderProps = {
  loop: PublicLetter
}

type LoopSearch = {
  spotify?: string
  spotify_action?: string
  spotify_error?: string
}

export const Route = createFileRoute("/_layout/loops/$loopId")({
  validateSearch: (search: Record<string, unknown>): LoopSearch => {
    return {
      spotify: typeof search.spotify === "string" ? search.spotify : undefined,
      spotify_action:
        typeof search.spotify_action === "string"
          ? search.spotify_action
          : undefined,
      spotify_error:
        typeof search.spotify_error === "string"
          ? search.spotify_error
          : undefined,
    }
  },
  loader: async ({ params, context }): Promise<IssueLoaderProps> => {
    const loop = await context.queryClient.ensureQueryData({
      ...readLetterLettersLetterLetterApiIdGetOptions({
        path: { letter_api_id: params.loopId },
      }),
    })
    return {
      loop,
    }
  },
  component: Issue,
})

function IssueContent() {
  const routeParams = Route.useParams()
  const { data: loop } = useSuspenseQuery({
    ...readLetterLettersLetterLetterApiIdGetOptions({
      path: { letter_api_id: routeParams.loopId },
    }),
  })
  const { data: group } = useSuspenseQuery({
    ...readGroupPartiesGroupGroupApiIdGetOptions({
      path: { group_api_id: loop.group.api_identifier },
    }),
  })
  // Subscribe so admin chrome (Edit Loop, reply tracker) updates when /me
  // changes in cache. Soft-fail: a mid-session /me error used to hide Edit
  // Loop / Send now with no recovery until remount restored the profile query.
  // SENT letters already recover via PublishedLoop's late-answers banner.
  const { currentUser, isFetching, refetch, showMeRetry } =
    useCurrentUserQuery()
  const { spotify, spotify_action, spotify_error } = Route.useSearch()
  const localDueDate = new Date(loop.send_at)
  const isGroupAdmin =
    group.admin.api_identifier === currentUser?.api_identifier
  const [editLoopOpen, setEditLoopOpen] = useState(false)
  const showAdminMeRetry = showMeRetry && loop.status !== "SENT"

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 md:px-8">
      {showAdminMeRetry && (
        <MeQueryErrorBanner
          onRetry={() => {
            void refetch()
          }}
          isRetrying={isFetching}
          description="Retry to restore admin actions like editing or sending this loop."
        />
      )}
      <header className="border-b pb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <Link
              to="/groups/$groupId/loops"
              params={{ groupId: group!.api_identifier }}
              className="text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {group!.name}
            </Link>
            {loop.title && (
              <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight md:text-3xl">
                {loop.title}
              </h1>
            )}
            {!loop.title && loop.number && (
              <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight md:text-3xl">
                Issue #{loop.number}
              </h1>
            )}
            {loop.status === "IN_PROGRESS" && (
              <p className="mt-2 text-sm text-muted-foreground">
                Due {localDueDate.toLocaleString()}
              </p>
            )}
          </div>
          {isGroupAdmin && loop.status !== "SENT" && (
            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
              <SendLetterNow loop={loop} isGroupAdmin={isGroupAdmin} />
              <Button variant="outline" onClick={() => setEditLoopOpen(true)}>
                Edit Loop
              </Button>
            </div>
          )}
        </div>
      </header>

      {/* Reply tracker: everyone sees it while the loop is in progress;
          once sent, the "Didn't reply" view stays admin-only. */}
      {(loop.status === "IN_PROGRESS" || isGroupAdmin) && (
        <div className="mt-6">
          <LoopReplyTracker loop={loop} />
        </div>
      )}

      <LoopQuestionActions loop={loop} />

      <div className="mt-8">
        {loop.status === "SENT" ? (
          <PublishedLoop loop={loop} />
        ) : (
          <DraftLoop loop={loop} isGroupAdmin={isGroupAdmin} />
        )}
      </div>
      <div className="mt-10 border-t pt-6">
        <AddSongsToSpotify
          loopApiId={loop.api_identifier}
          spotify={spotify}
          spotifyAction={spotify_action}
          spotifyError={spotify_error}
        />
      </div>
      <EditLetter
        isOpen={editLoopOpen}
        onClose={() => setEditLoopOpen(false)}
        loop={loop}
      />
    </div>
  )
}

function Issue() {
  const { loopId } = Route.useParams()
  return (
    <div key={loopId} className="w-full">
      <RouteQueryErrorBoundary
        title="Couldn't load loop"
        fallbackWrapperClassName="mx-auto w-full max-w-3xl px-4 py-8 md:px-8"
        resetKeys={[loopId]}
      >
        <Suspense
          fallback={
            <div className="mx-auto w-full max-w-3xl px-4 py-8 text-sm text-muted-foreground md:px-8">
              Loading...
            </div>
          }
        >
          <IssueContent />
        </Suspense>
      </RouteQueryErrorBoundary>
    </div>
  )
}
