import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Loader2 } from "lucide-react"
import { Suspense, useEffect, useState } from "react"
import {
  listLettersLettersLettersGetOptions,
  readGroupPartiesGroupGroupApiIdGetOptions,
} from "../../../../client/@tanstack/react-query.gen"
import { RouteQueryErrorBoundary } from "../../../../components/Common/RouteQueryErrorBoundary"
import { DocumentsGrid } from "../../../../components/Document/DocumentsGrid"
import { GroupKeyValuesTable } from "../../../../components/GroupKeyValues/GroupKeyValuesTable"
import { AdhocLoopsTab } from "../../../../components/Loops/AdhocLoopsTab"
import { LoopsTab } from "../../../../components/Loops/LoopsTab"
import { GroupSpotifyPlaylist } from "../../../../components/Spotify/GroupSpotifyPlaylist"
import { useGroupKeyValues } from "../../../../hooks/useGroupKeyValues"

type LoopsSearchParams = {
  offset?: number
  limit?: number
  spotify?: string
  spotify_action?: string
  spotify_error?: string
}

const GROUP_TAB_HASHES = ["loops", "adhoc-loops", "store", "documents"] as const

function isGroupTabHash(hash: string): boolean {
  return (GROUP_TAB_HASHES as readonly string[]).includes(hash)
}

export const Route = createFileRoute("/_layout/groups/$groupId/loops")({
  validateSearch: (search: Record<string, unknown>): LoopsSearchParams => {
    const raw = search as Record<string, string>
    return {
      offset: Number.parseInt(raw.offset) || undefined,
      limit: Number.parseInt(raw.limit) || undefined,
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
  component: LoopsContent,
})

export function GroupStoreTab({ groupId }: { groupId: string }) {
  const { data } = useGroupKeyValues(groupId)

  return (
    <GroupKeyValuesTable
      key={groupId}
      keyValues={{
        key_values: data?.key_values ?? {},
      }}
      groupApiId={groupId}
    />
  )
}

function LoopsContentLoader() {
  const groupId = Route.useParams().groupId
  const { offset, limit, spotify, spotify_action, spotify_error } =
    Route.useSearch()

  const { data: loops } = useSuspenseQuery({
    ...listLettersLettersLettersGetOptions({
      query: {
        group_api_id: groupId,
        skip: offset,
        limit: limit,
      },
    }),
  })

  const { data: group } = useSuspenseQuery({
    ...readGroupPartiesGroupGroupApiIdGetOptions({
      path: { group_api_id: groupId },
    }),
  })

  // Store and Documents each useSuspenseQuery. Without nested boundaries,
  // a failed list tears down LoopsContentLoader and the outer group
  // boundary replaces the whole page (heading + tabs) with "Couldn't load
  // group". Scope recovery to the active tab so Loops/Adhoc stay usable.
  const tabSuspenseFallback = (
    <div className="flex justify-center py-12">
      <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
    </div>
  )

  const tabsConfig = [
    {
      title: "Loops",
      hash: "loops",
      component: () => (
        <LoopsTab
          loops={loops.filter((loop) => loop.letter_type === "CYCLIC")}
          group={group}
        />
      ),
    },
    {
      title: "Adhoc Loops",
      hash: "adhoc-loops",
      component: () => (
        <AdhocLoopsTab
          loops={loops.filter((loop) => loop.letter_type === "ADHOC")}
          group={group}
        />
      ),
    },
    {
      title: "Store",
      hash: "store",
      component: () => (
        <RouteQueryErrorBoundary
          title="Couldn't load store"
          resetKeys={[groupId]}
        >
          <Suspense fallback={tabSuspenseFallback}>
            <GroupStoreTab groupId={groupId} />
          </Suspense>
        </RouteQueryErrorBoundary>
      ),
    },
    {
      title: "Documents",
      hash: "documents",
      component: () => (
        <RouteQueryErrorBoundary
          title="Couldn't load documents"
          resetKeys={[groupId]}
        >
          <Suspense fallback={tabSuspenseFallback}>
            <DocumentsGrid groupApiId={groupId} />
          </Suspense>
        </RouteQueryErrorBoundary>
      ),
    },
  ]

  const getInitialTab = (): string => {
    if (typeof window !== "undefined") {
      const hash = window.location.hash.slice(1)
      if (isGroupTabHash(hash)) {
        return hash
      }
    }
    return "loops"
  }

  const [activeTab, setActiveTab] = useState(getInitialTab)

  const handleTabChange = (value: string) => {
    setActiveTab(value)
    window.location.hash = value
  }

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.slice(1)
      if (isGroupTabHash(hash)) {
        setActiveTab(hash)
      }
    }

    window.addEventListener("hashchange", handleHashChange)
    handleHashChange()

    return () => {
      window.removeEventListener("hashchange", handleHashChange)
    }
  }, [])

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-8">
      <h1 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">
        {group!.name}
      </h1>
      <GroupSpotifyPlaylist
        groupId={group!.api_identifier}
        groupName={group!.name}
        offset={offset}
        limit={limit}
        spotify={spotify}
        spotifyAction={spotify_action}
        spotifyError={spotify_error}
      />
      <div className="mt-6">
        <Tabs value={activeTab} onValueChange={handleTabChange}>
          <TabsList className="w-full">
            {tabsConfig.map((tab) => (
              <TabsTrigger key={tab.hash} value={tab.hash}>
                {tab.title}
              </TabsTrigger>
            ))}
          </TabsList>
          {tabsConfig.map((tab) => (
            <TabsContent key={tab.hash} value={tab.hash}>
              {tab.component()}
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </div>
  )
}

function LoopsContent() {
  const groupId = Route.useParams().groupId
  return (
    <RouteQueryErrorBoundary
      title="Couldn't load group"
      fallbackWrapperClassName="mx-auto w-full max-w-5xl px-4 py-8 md:px-8"
      resetKeys={[groupId]}
    >
      <Suspense
        fallback={
          <div className="flex justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        }
      >
        <LoopsContentLoader key={groupId} />
      </Suspense>
    </RouteQueryErrorBoundary>
  )
}
