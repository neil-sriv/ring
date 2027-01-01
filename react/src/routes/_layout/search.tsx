import { createFileRoute, useNavigate } from "@tanstack/react-router"
import {
  ArrowRight,
  Loader2,
  Search as SearchIcon,
  SearchX,
} from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import type { SearchHit, SearchSort, SearchableType } from "../../client"
import {
  performSearchSearchSearchGetInfiniteOptions,
  readGroupPartiesGroupGroupApiIdGetOptions,
} from "../../client/@tanstack/react-query.gen"
import { SearchFilters } from "../../components/Common/SearchFilters"
import { SearchResultRow } from "../../components/Common/SearchResultRow"
import { useCurrentUserQuery } from "../../hooks/useCurrentUserQuery"
import { registerSearchFocusHandler } from "../../lib/globalKeyboardShortcuts"

const SEARCH_SORTS = [
  "relevance",
  "created_at_desc",
  "created_at_asc",
] as const satisfies readonly SearchSort[]

interface SearchRouteParams {
  q?: string
  group?: string
  responder?: string
  sort?: SearchSort
}

function trimmedParam(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined
}

export const Route = createFileRoute("/_layout/search")({
  component: Search,
  validateSearch: (search: Record<string, unknown>): SearchRouteParams => {
    const q = trimmedParam(search.q)
    const group = trimmedParam(search.group)
    const responder = group ? trimmedParam(search.responder) : undefined
    const sort = SEARCH_SORTS.find((option) => option === search.sort)
    return {
      ...(q ? { q } : {}),
      ...(group ? { group } : {}),
      ...(responder ? { responder } : {}),
      ...(sort && sort !== "relevance" ? { sort } : {}),
    }
  },
})

const SEARCH_PAGE_SIZE = 10

const SEARCH_TYPE_FILTERS: { value: SearchableType; label: string }[] = [
  { value: "group", label: "Groups" },
  { value: "user", label: "Users" },
  { value: "question", label: "Questions" },
  { value: "response", label: "Responses" },
  { value: "letter", label: "Letters" },
]

function SearchContent() {
  const { q, group, responder, sort } = Route.useSearch()
  const activeSort: SearchSort = sort ?? "relevance"
  const navigate = useNavigate()
  const { currentUser } = useCurrentUserQuery()
  const {
    data: selectedGroup,
    isError: isSelectedGroupError,
    isFetching: isSelectedGroupFetching,
    refetch: refetchSelectedGroup,
  } = useQuery({
    ...readGroupPartiesGroupGroupApiIdGetOptions({
      path: { group_api_id: group ?? "" },
    }),
    enabled: Boolean(group),
  })
  // Keep Retry visible across an in-flight refetch (button shows Retrying…).
  const showSelectedGroupRetry = Boolean(group) && isSelectedGroupError
  const groups = [...(currentUser?.groups ?? [])].sort((left, right) =>
    left.name.localeCompare(right.name),
  )
  const members = [...(selectedGroup?.members ?? [])].sort((left, right) =>
    (left.name || left.email).localeCompare(right.name || right.email),
  )
  const [searchQuery, setSearchQuery] = useState(q ?? "")
  const [submittedQuery, setSubmittedQuery] = useState(q?.trim() ?? "")
  const [hasSubmittedSearch, setHasSubmittedSearch] = useState(
    Boolean(q?.trim()),
  )
  const [selectedTypes, setSelectedTypes] = useState<SearchableType[]>([])
  const searchInputRef = useRef<HTMLInputElement>(null)
  const loadMoreRef = useRef<HTMLDivElement>(null)

  // Sync from the ?q= param so command-palette handoffs run the search even
  // when this route is already mounted (navigating /search -> /search), and
  // reset to a clean page when navigating here without ?q= so the URL always
  // matches what is shown.
  useEffect(() => {
    const trimmed = q?.trim()
    if (q && trimmed) {
      setSearchQuery(q)
      setSubmittedQuery(trimmed)
      setHasSubmittedSearch(true)
    } else {
      setSearchQuery("")
      setSubmittedQuery("")
      setHasSubmittedSearch(false)
    }
  }, [q])

  const toggleType = (type: SearchableType) => {
    setSelectedTypes((current) =>
      current.includes(type)
        ? current.filter((selected) => selected !== type)
        : [...current, type],
    )
  }

  // Sorted copy so the query key (and cache entry) is independent of the
  // order the chips were toggled in.
  const activeTypes = [...selectedTypes].sort()

  useEffect(() => {
    searchInputRef.current?.focus()
    registerSearchFocusHandler(() => searchInputRef.current?.focus())
    return () => registerSearchFocusHandler(null)
  }, [])

  const {
    data: searchResults,
    error,
    isError,
    isFetching,
    isPending,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useInfiniteQuery({
    ...performSearchSearchSearchGetInfiniteOptions({
      query: {
        query: submittedQuery,
        limit: SEARCH_PAGE_SIZE,
        ...(activeTypes.length > 0 ? { types: activeTypes } : {}),
        ...(group ? { group_api_id: group } : {}),
        ...(responder ? { participant_api_id: responder } : {}),
        ...(activeSort !== "relevance" ? { sort: activeSort } : {}),
      },
    }),
    initialPageParam: 0,
    getNextPageParam: (lastPage, allPages) => {
      // A partial page means the results are exhausted; otherwise the next
      // offset is the number of results loaded so far.
      if (lastPage.results.length < SEARCH_PAGE_SIZE) {
        return undefined
      }
      return allPages.reduce((count, page) => count + page.results.length, 0)
    },
    enabled: hasSubmittedSearch && Boolean(submittedQuery),
  })

  const searchHits = searchResults?.pages.flatMap((page) => page.results) ?? []

  // Auto-fetch the next page when the sentinel below the results scrolls
  // into view (within 200px of the viewport). Gated on isError so a failed
  // page fetch doesn't re-arm the observer and hammer retries while the
  // sentinel is still in view; recovery goes through the explicit retry
  // button instead.
  useEffect(() => {
    const sentinel = loadMoreRef.current
    if (!sentinel || !hasNextPage || isFetchingNextPage || isError) {
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          fetchNextPage()
        }
      },
      { rootMargin: "200px" },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage])

  const handleSearch = async () => {
    const trimmedQuery = searchQuery.trim()
    if (!trimmedQuery) {
      return
    }
    setHasSubmittedSearch(true)
    // Keep ?q= in sync so the current search is shareable and survives
    // reloads.
    if (trimmedQuery !== q) {
      navigate({
        to: "/search",
        search: {
          q: trimmedQuery,
          ...(group ? { group } : {}),
          ...(responder ? { responder } : {}),
          ...(sort ? { sort } : {}),
        },
        replace: true,
      })
    }
    if (trimmedQuery === submittedQuery) {
      await refetch()
      return
    }
    setSubmittedQuery(trimmedQuery)
  }

  const hasResults = searchHits.length > 0
  const showInitialLoading = hasSubmittedSearch && isPending
  const hasEmptyResults =
    hasSubmittedSearch && !isPending && !isError && !hasResults
  const hasActiveFilters =
    selectedTypes.length > 0 ||
    Boolean(group) ||
    Boolean(responder) ||
    activeSort !== "relevance"

  const clearFilters = () => {
    setSelectedTypes([])
    navigate({
      to: "/search",
      search: {
        ...(q ? { q } : {}),
      },
      replace: true,
    })
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 md:px-8">
      <h1 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">
        Search
      </h1>
      <div className="relative mt-6">
        <SearchIcon
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          ref={searchInputRef}
          type="text"
          placeholder="Search… author:name status:open"
          className="h-11 pl-10 pr-12"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              handleSearch()
            }
          }}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label="Search"
          onClick={handleSearch}
          disabled={!searchQuery.trim()}
          className="absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        >
          {isFetching && !isFetchingNextPage ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          )}
        </Button>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">
        GitHub-style filters: <span className="font-mono">author:jane</span>,{" "}
        <span className="font-mono">status:open</span>,{" "}
        <span className="font-mono">status:published</span>,{" "}
        <span className="font-mono">author:@me</span>
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {SEARCH_TYPE_FILTERS.map(({ value, label }) => {
          const isSelected = selectedTypes.includes(value)
          return (
            <Button
              key={value}
              variant={isSelected ? "secondary" : "outline"}
              size="sm"
              aria-pressed={isSelected}
              onClick={() => toggleType(value)}
              className={
                isSelected
                  ? "h-7 rounded-full px-3 text-xs"
                  : "h-7 rounded-full px-3 text-xs text-muted-foreground"
              }
            >
              {label}
            </Button>
          )
        })}
        {selectedTypes.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSelectedTypes([])}
            className="h-7 rounded-full px-2 text-xs text-muted-foreground"
          >
            Clear
          </Button>
        )}
      </div>

      <SearchFilters
        groups={groups}
        members={members}
        groupApiId={group}
        groupLabel={selectedGroup?.name}
        participantApiId={responder}
        sort={activeSort}
        onGroupChange={(groupApiId) => {
          navigate({
            to: "/search",
            search: {
              ...(q ? { q } : {}),
              ...(groupApiId ? { group: groupApiId } : {}),
              ...(sort ? { sort } : {}),
            },
            replace: true,
          })
        }}
        onParticipantChange={(participantApiId) => {
          navigate({
            to: "/search",
            search: {
              ...(q ? { q } : {}),
              ...(group ? { group } : {}),
              ...(participantApiId ? { responder: participantApiId } : {}),
              ...(sort ? { sort } : {}),
            },
            replace: true,
          })
        }}
        onSortChange={(nextSort) => {
          navigate({
            to: "/search",
            search: {
              ...(q ? { q } : {}),
              ...(group ? { group } : {}),
              ...(responder ? { responder } : {}),
              ...(nextSort !== "relevance" ? { sort: nextSort } : {}),
            },
            replace: true,
          })
        }}
      />

      {showSelectedGroupRetry && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 bg-destructive/10 p-3">
          <div>
            <p className="text-sm font-semibold">Couldn't load group members</p>
            <p className="text-sm text-muted-foreground">
              Responder filters need the selected group's member list.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void refetchSelectedGroup()
            }}
            disabled={isSelectedGroupFetching}
          >
            {isSelectedGroupFetching ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Retrying...
              </>
            ) : (
              "Retry"
            )}
          </Button>
        </div>
      )}

      {showInitialLoading && (
        <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Searching...</span>
        </div>
      )}

      {hasSubmittedSearch && !isPending && isError && !isFetchNextPageError && (
        <div className="mt-6 flex flex-col items-center rounded-lg border border-dashed px-6 py-12 text-center">
          <SearchX
            className="h-8 w-8 text-destructive/70"
            strokeWidth={1.5}
            aria-hidden
          />
          <h3 className="mt-4 font-display text-lg font-medium text-destructive">
            Search failed
          </h3>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {error instanceof Error && error.message
              ? error.message
              : "Something went wrong. Please try again."}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-6"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            {isFetching ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Retrying...
              </>
            ) : (
              "Retry"
            )}
          </Button>
        </div>
      )}

      {hasEmptyResults && (
        <div className="mt-6 flex flex-col items-center rounded-lg border border-dashed px-6 py-16 text-center">
          <SearchX
            className="h-8 w-8 text-muted-foreground/60"
            strokeWidth={1.5}
            aria-hidden
          />
          <h3 className="mt-4 font-display text-lg font-medium">No results</h3>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            No results found for "{submittedQuery}"
            {hasActiveFilters ? " with the selected filters." : "."}
          </p>
          {hasActiveFilters && (
            <Button
              variant="outline"
              size="sm"
              className="mt-6"
              onClick={clearFilters}
            >
              Clear filters
            </Button>
          )}
        </div>
      )}

      {hasResults && (
        <div className="mt-6">
          <p className="px-3 text-xs text-muted-foreground">
            {searchHits.length}
            {hasNextPage ? "+" : ""} result
            {searchHits.length === 1 && !hasNextPage ? "" : "s"}
          </p>
          <div className="mt-2 flex flex-col gap-0.5">
            {searchHits.map((result: SearchHit) => (
              <SearchResultRow
                key={result.api_identifier}
                result={result}
                showTimestamp={activeSort !== "relevance"}
              />
            ))}
          </div>
          <div ref={loadMoreRef} aria-hidden="true" />
          {isFetchingNextPage && (
            <div className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Loading more...</span>
            </div>
          )}
          {isFetchNextPageError && !isFetchingNextPage && (
            <div className="flex items-center justify-center gap-3 py-4 text-sm text-muted-foreground">
              <span>Couldn't load more results.</span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => fetchNextPage()}
              >
                Retry
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function Search() {
  return <SearchContent />
}
