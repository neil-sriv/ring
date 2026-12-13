import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { createFileRoute, redirect } from "@tanstack/react-router"
import { Loader2 } from "lucide-react"
import { Suspense } from "react"
import type { GroupLinked } from "../../../../client"
import { readGroupPartiesGroupGroupApiIdGetOptions } from "../../../../client/@tanstack/react-query.gen"
import { RouteQueryErrorBoundary } from "../../../../components/Common/RouteQueryErrorBoundary"
import GroupInformation from "../../../../components/Groups/GroupInformation"
import GroupLoopSettings from "../../../../components/Groups/GroupLoopSettings"
import GroupMembershipSettings from "../../../../components/Groups/GroupMembershipSettings"

export const Route = createFileRoute("/_layout/groups/$groupId/settings")({
  beforeLoad: async ({ context, params }): Promise<{ group?: GroupLinked }> => {
    const group = await context.queryClient.ensureQueryData({
      ...readGroupPartiesGroupGroupApiIdGetOptions({
        path: { group_api_id: params.groupId },
      }),
      // Mutations often invalidate this key without active observers; without
      // revalidateIfStale, ensureQueryData would keep serving the warm cache.
      revalidateIfStale: true,
    })
    const currentUser = context.auth.user
    // Match the API: only the group admin may change settings. Soft-nav and
    // deep links from non-admins used to throw a raw Error (blank router
    // error UI); send them back to the group's loops instead.
    if (currentUser?.api_identifier !== group.admin.api_identifier) {
      throw redirect({
        to: "/groups/$groupId/loops",
        params: { groupId: params.groupId },
      })
    }
    return { group: group }
  },
  loader: async ({ context: { group } }) => group,
  component: GroupSettings,
})

const tabsConfig = [
  {
    title: "Group Information",
    value: "group-information",
    component: GroupInformation,
  },
  {
    title: "Membership",
    value: "membership",
    component: GroupMembershipSettings,
  },
  {
    title: "Loop Settings",
    value: "loop-settings",
    component: GroupLoopSettings,
  },
]

function GroupSettings() {
  const finalTabs = tabsConfig
  const loadedGroup = Route.useLoaderData()
  const { groupId } = Route.useParams()
  if (!loadedGroup) {
    return null
  }

  // Tab bodies useSuspenseQuery the same group key. Without a nested
  // boundary, a failed refetch with an empty cache blanked each tab
  // (`return null`) while the heading stayed — no Retry. Scope recovery
  // to the tabs so "Group Settings" + tab list remain usable.
  const tabSuspenseFallback = (
    <div className="flex justify-center py-12">
      <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
    </div>
  )

  return (
    <div
      key={loadedGroup.api_identifier}
      className="mx-auto w-full max-w-5xl px-4 py-8 md:px-8"
    >
      <h1 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">
        Group Settings
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">{loadedGroup.name}</p>
      <div className="mt-6">
        <Tabs defaultValue={finalTabs[0].value}>
          <TabsList>
            {finalTabs.map((tab) => (
              <TabsTrigger key={tab.value} value={tab.value}>
                {tab.title}
              </TabsTrigger>
            ))}
          </TabsList>
          {finalTabs.map((tab) => (
            <TabsContent key={tab.value} value={tab.value} className="mt-6">
              <RouteQueryErrorBoundary
                title="Couldn't load group settings"
                resetKeys={[groupId, tab.value]}
              >
                <Suspense fallback={tabSuspenseFallback}>
                  <tab.component groupId={loadedGroup.api_identifier} />
                </Suspense>
              </RouteQueryErrorBoundary>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </div>
  )
}
