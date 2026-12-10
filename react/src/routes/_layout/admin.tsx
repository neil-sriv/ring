import { useSuspenseQuery } from "@tanstack/react-query"
import { createFileRoute, redirect } from "@tanstack/react-router"

import { Badge } from "@/components/ui/badge"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Suspense } from "react"
import type { UserLinked } from "../../client"
import { readUsersPartiesUsersGetOptions } from "../../client/@tanstack/react-query.gen"
import ActionsMenu from "../../components/Common/ActionsMenu"
import Navbar from "../../components/Common/Navbar"
import { RouteQueryErrorBoundary } from "../../components/Common/RouteQueryErrorBoundary"

export const Route = createFileRoute("/_layout/admin")({
  component: Admin,
  // Soft-nav and deep links from non-admins used to throw a raw Error
  // (blank router error UI). Send them home instead, matching group
  // settings' unauthorized redirect.
  beforeLoad: ({ context }) => {
    if (!context.auth.user?.admin) {
      throw redirect({ to: "/" })
    }
  },
  loader: ({ context }) => {
    // beforeLoad already gated admin; auth.user is set by _layout.
    return context.auth.user as UserLinked
  },
})

const MembersTableBody = () => {
  const currentUser = Route.useLoaderData<UserLinked>()

  const { data: users } = useSuspenseQuery({
    ...readUsersPartiesUsersGetOptions(),
  })

  return (
    <TableBody>
      {users.map((user) => (
        <TableRow key={user.api_identifier}>
          <TableCell>
            <div className="flex items-center gap-2">
              <span
                className={user.name ? "font-medium" : "text-muted-foreground"}
              >
                {user.name || "N/A"}
              </span>
              {currentUser?.api_identifier === user.api_identifier && (
                <Badge variant="secondary">You</Badge>
              )}
            </div>
            <p className="mt-0.5 break-all text-xs text-muted-foreground md:hidden">
              {user.email}
            </p>
          </TableCell>
          <TableCell className="hidden md:table-cell">{user.email}</TableCell>
          <TableCell className="hidden font-mono text-xs text-muted-foreground lg:table-cell">
            {user.api_identifier}
          </TableCell>
          <TableCell className="hidden sm:table-cell">
            <Badge variant="success">Active</Badge>
          </TableCell>
          <TableCell className="text-right">
            <ActionsMenu type="User" value={user} />
          </TableCell>
        </TableRow>
      ))}
    </TableBody>
  )
}

const SKELETON_CELL_CLASSES = [
  "",
  "hidden md:table-cell",
  "hidden lg:table-cell",
  "hidden sm:table-cell",
  "",
]

const MembersBodySkeleton = () => {
  return (
    <TableBody>
      {new Array(5).fill(null).map((_, rowIndex) => (
        <TableRow key={rowIndex}>
          {SKELETON_CELL_CLASSES.map((cellClass, cellIndex) => (
            <TableCell key={cellIndex} className={cellClass}>
              <Skeleton className="h-4 w-full" />
            </TableCell>
          ))}
        </TableRow>
      ))}
    </TableBody>
  )
}

function AdminUsersTable() {
  return (
    <RouteQueryErrorBoundary title="Couldn't load users">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-[20%]">Full name</TableHead>
            <TableHead className="hidden w-[30%] md:table-cell">
              Email
            </TableHead>
            <TableHead className="hidden w-[30%] lg:table-cell">
              API ID
            </TableHead>
            <TableHead className="hidden w-[10%] sm:table-cell">
              Status
            </TableHead>
            <TableHead className="w-[10%] text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <Suspense fallback={<MembersBodySkeleton />}>
          <MembersTableBody />
        </Suspense>
      </Table>
    </RouteQueryErrorBoundary>
  )
}

function Admin() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 md:px-8">
      <h1 className="font-display text-2xl font-semibold tracking-tight md:text-3xl">
        Admin
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Manage everyone with a Ring account.
      </p>
      <Navbar type={"User"} />
      <AdminUsersTable />
    </div>
  )
}
