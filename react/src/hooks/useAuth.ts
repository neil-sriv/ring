import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"

import type { AxiosError } from "axios"
import type {
  LoginAccessTokenLoginAccessTokenPostError,
  UserLinked,
} from "../client"
import { loginAccessTokenLoginAccessTokenPostMutation } from "../client/@tanstack/react-query.gen"
import { connectionErrorMessage, formatApiErrorDetail } from "../util/misc"
import { currentUserQueryOptions, forgetCurrentUser } from "./meQuery"

export interface AuthContext {
  isAuthenticated?: boolean
  user: UserLinked | undefined
}

const useAuth = (next?: string) => {
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const queryClient = useQueryClient()

  const loginMutation = useMutation({
    ...loginAccessTokenLoginAccessTokenPostMutation(),
    onSuccess: async (data) => {
      localStorage.setItem("access_token", data.access_token)
      // `_layout` redirects to /login with a soft SPA redirect, which keeps the
      // QueryClient alive, so the previous session's cache can still be warm
      // (dashboard letters included, at staleTime 30s). Wipe it like the logout
      // paths do, then fetch the new identity before entering the shell.
      forgetCurrentUser(queryClient)
      queryClient.clear()
      await queryClient.fetchQuery(currentUserQueryOptions())
      // Redirect to the next parameter if provided, otherwise go to home
      // Use TanStack Router's hash option to preserve hash fragments
      if (next) {
        // Parse the next URL to extract pathname, search, and hash
        const url = new URL(next, window.location.origin)
        const pathname = url.pathname
        const search = url.search
        const hash = url.hash.slice(1) // Remove the '#' character

        if (hash) {
          navigate({
            to: pathname + search,
            hash: hash,
          })
        } else {
          navigate({
            to: pathname + search,
          })
        }
      } else {
        navigate({ to: "/" })
      }
    },
    onError: (err: AxiosError<LoginAccessTokenLoginAccessTokenPostError>) => {
      setError(
        connectionErrorMessage(err) ??
          formatApiErrorDetail(
            err.response?.data?.detail,
            "Incorrect email or password",
          ),
      )
    },
  })

  const logout = () => {
    forgetCurrentUser(queryClient)
    localStorage.removeItem("access_token")
    navigate({ to: "/login" })
  }

  return {
    loginMutation,
    logout,
    error,
    resetError: () => setError(null),
  }
}

export default useAuth
