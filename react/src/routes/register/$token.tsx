import {
  Link as RouterLink,
  createFileRoute,
  redirect,
} from "@tanstack/react-router"
import { Eye, EyeOff, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"
import { type SubmitHandler, useForm } from "react-hook-form"

import { RingMark } from "@/components/Common/RingMark"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useQuery } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import type { UserCreate } from "../../client"
import { validateTokenInvitesTokenTokenGetOptions } from "../../client/@tanstack/react-query.gen"
import useRegister from "../../hooks/useRegister"
import { useSubmitOnce } from "../../hooks/useSubmitOnce"
import { emailPattern } from "../../util/misc"
import { REQUEST_TIMEOUT_MS } from "../../util/requestTimeout"

export const Route = createFileRoute("/register/$token")({
  component: Register,
  beforeLoad: async ({ context }) => {
    // Gate on a verified session, not on a leftover localStorage token, so an
    // expired session cannot swallow the invite token in the URL.
    if (context.auth.isAuthenticated) {
      throw redirect({
        to: "/groups",
      })
    }
  },
  loader: async ({ params, context }) => {
    await context.queryClient
      .ensureQueryData({
        ...validateTokenInvitesTokenTokenGetOptions({
          path: { token: params.token },
        }),
      })
      .catch(() => {
        // Invalid tokens and load failures both land in the Register query
        // state below (invalid-invite vs Retry), so swallowing here is fine.
      })
  },
})

/**
 * Invite validation returns 400 for expired/used/unknown tokens. Treat other
 * 4xx the same (client rejection) so a hung network or 5xx can offer Retry
 * instead of the permanent "Invite link invalid" dead-end.
 */
function isInvalidInviteError(error: unknown): boolean {
  if (!isAxiosError(error)) {
    return false
  }
  const status = error.response?.status
  return typeof status === "number" && status >= 400 && status < 500
}

function RegisterBrand() {
  return (
    <RouterLink
      to="/"
      className="inline-flex flex-col items-center gap-3 font-display text-3xl font-semibold tracking-tight text-foreground"
    >
      <RingMark className="h-10 w-10 text-primary" />
      Ring
    </RouterLink>
  )
}

function Register() {
  const { token } = Route.useParams()
  // Subscribe to the invite validation query so cache writes from the route
  // loader (and later refetches) re-render this page. getQueryData alone never
  // re-renders, and hooks below must run on every render — never after an
  // early return for an invalid token (Rules of Hooks).
  const {
    data: invite,
    isPending,
    isError,
    error: inviteError,
    isFetching,
    refetch,
  } = useQuery({
    ...validateTokenInvitesTokenTokenGetOptions({
      path: { token },
    }),
    retry: false,
  })
  // Trust the cached invite. A later refetch that errors keeps the last
  // successful payload (isError flips true while data stays set), so tying
  // validity to isError would wipe a filled form on a transient blip.
  const validToken = Boolean(invite)
  const invalidInvite = isError && isInvalidInviteError(inviteError)
  // TanStack Query can clear isError at the start of a refetch. Latch
  // transient failures so Retry stays up (with Retrying…) instead of
  // flashing the initial spinner or the permanent invalid-invite dead-end.
  const [hadTransientValidateError, setHadTransientValidateError] =
    useState(false)
  useEffect(() => {
    if (invite || invalidInvite) {
      setHadTransientValidateError(false)
      return
    }
    if (isError) {
      setHadTransientValidateError(true)
    }
  }, [invite, invalidInvite, isError])
  const showValidateRetry =
    !invite && !invalidInvite && (isError || hadTransientValidateError)
  const showInvalidInvite = !invite && invalidInvite

  const [showPassword, setShowPassword] = useState(false)
  const { registerMutation, error, resetError } = useRegister()
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<UserCreate>({
    mode: "onBlur",
    criteriaMode: "all",
    defaultValues: {
      email: "",
      name: "",
      password: "",
    },
  })

  // RHF isSubmitting clears as soon as the async submit settles; keep fields
  // locked for the full request via mutateAsync + isPending (same pattern as
  // login). Without this, users can edit name/email/password mid-flight.
  const submitOnce = useSubmitOnce()
  const isSaving =
    isSubmitting || registerMutation.isPending || submitOnce.pending

  const onSubmit: SubmitHandler<UserCreate> = async (data) => {
    await submitOnce.run(async () => {
      resetError()
      try {
        await registerMutation.mutateAsync({
          body: data,
          path: { token: token },
          timeout: REQUEST_TIMEOUT_MS,
        })
      } catch {
        // error is handled by useRegister hook. Swallow so handleSubmit clears
        // isSubmitting and Register unlocks after a hang/timeout.
      }
    })
  }

  if (
    !invite &&
    isPending &&
    !hadTransientValidateError &&
    !invalidInvite &&
    !isError
  ) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm text-center">
          <RegisterBrand />
          <div className="mt-8 flex justify-center">
            <Loader2
              className="h-6 w-6 animate-spin text-muted-foreground"
              aria-label="Checking invite"
            />
          </div>
        </div>
      </div>
    )
  }

  if (showValidateRetry) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm text-center">
          <RegisterBrand />
          <h1 className="mt-6 text-lg font-semibold">
            Couldn&apos;t check invite
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {inviteError instanceof Error && inviteError.message
              ? inviteError.message
              : "Something went wrong. Please try again."}
          </p>
          <Button
            variant="outline"
            className="mt-8 w-full"
            onClick={() => {
              void refetch()
            }}
            disabled={isFetching}
          >
            {isFetching ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Retrying...
              </>
            ) : (
              "Retry"
            )}
          </Button>
          <div className="mt-4 text-center">
            <RouterLink
              to="/login"
              className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Back to login
            </RouterLink>
          </div>
        </div>
      </div>
    )
  }

  if (showInvalidInvite || !validToken) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4">
        <div className="w-full max-w-sm text-center">
          <RegisterBrand />
          <h1 className="mt-6 text-lg font-semibold">Invite link invalid</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            This invite may have expired, already been used, or the link is
            incorrect. Ask a group admin for a new invite.
          </p>
          <Button asChild className="mt-8 w-full">
            <RouterLink to="/login">Back to login</RouterLink>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm">
        <div className="text-center">
          <RegisterBrand />
          <h1 className="mt-6 text-lg font-semibold">Create your account</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            You&apos;ve been invited to write letters with your group.
          </p>
        </div>
        <form
          onSubmit={handleSubmit(onSubmit)}
          className="mt-8 flex flex-col gap-5"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="name">Name</Label>
            <Input
              id="name"
              {...register("name")}
              placeholder="Name"
              type="text"
              required
              disabled={isSaving}
              className={errors.name ? "border-destructive" : ""}
            />
            {errors.name && (
              <p className="text-xs text-destructive">{errors.name.message}</p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              {...register("email", {
                pattern: emailPattern,
              })}
              placeholder="Email"
              type="email"
              required
              disabled={isSaving}
              className={errors.email || error ? "border-destructive" : ""}
            />
            {errors.email && (
              <p className="text-xs text-destructive">{errors.email.message}</p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input
                id="password"
                {...register("password")}
                type={showPassword ? "text" : "password"}
                placeholder="Password"
                required
                disabled={isSaving}
                className={error ? "border-destructive pr-10" : "pr-10"}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                disabled={isSaving}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors disabled:pointer-events-none disabled:opacity-50"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
          </div>

          <Button type="submit" disabled={isSaving} className="w-full">
            {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
            Register
          </Button>

          <div className="text-center">
            <RouterLink
              to="/login"
              className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Already have an account?
            </RouterLink>
          </div>
        </form>
      </div>
    </div>
  )
}
