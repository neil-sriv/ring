import { Plus } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import type { GroupLinked, MinimalLetter } from "../../client"
import { listLettersLettersLettersGetQueryKey } from "../../client/@tanstack/react-query.gen"
import { useCurrentUserQuery } from "../../hooks/useCurrentUserQuery"
import { MeQueryErrorBanner } from "../Common/MeQueryErrorBanner"
import AddLetter from "./AddLoop"

type LoopNavProps = {
  loops: MinimalLetter[]
  group: GroupLinked
}

function LoopNav(props: LoopNavProps): JSX.Element {
  const [addLetterOpen, setAddLetterOpen] = useState(false)
  const enabled =
    props.loops.filter((loop) => loop.status === "UPCOMING").length === 0
  const queryClient = useQueryClient()
  const router = useRouter()
  // Subscribe so admin chrome ("Start Next Loop") updates when /me is
  // refetched or overwritten in cache. getQueryData alone never re-renders.
  // Soft-fail: a mid-session /me error used to hide Start Next Loop with no
  // recovery until a full remount/navigation restored the profile query.
  const { currentUser, isFetching, refetch, showMeRetry } =
    useCurrentUserQuery()

  const onClick = (): void => {
    queryClient.invalidateQueries({
      queryKey: listLettersLettersLettersGetQueryKey({
        query: { group_api_id: props.group.api_identifier },
      }),
    })
    router.invalidate()
    enabled ? setAddLetterOpen(true) : null
  }
  return (
    <>
      <div className="flex flex-col gap-3">
        {showMeRetry && (
          <MeQueryErrorBanner
            onRetry={() => {
              void refetch()
            }}
            isRetrying={isFetching}
            description="Retry to restore admin actions like starting the next loop."
            className="mb-0"
          />
        )}
        <div className="flex">
          {props.group.admin.api_identifier === currentUser?.api_identifier && (
            <Button onClick={() => onClick()} disabled={!enabled}>
              <Plus className="h-4 w-4" />
              {enabled ? "Start Next Loop" : "Upcoming loop scheduled"}
            </Button>
          )}
          <AddLetter
            isOpen={addLetterOpen}
            onClose={() => setAddLetterOpen(false)}
            groupApiId={props.group.api_identifier}
          />
        </div>
      </div>
    </>
  )
}

export default LoopNav
