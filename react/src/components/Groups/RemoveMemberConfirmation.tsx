import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import type { AxiosError } from "axios"
import { Loader2 } from "lucide-react"
import { useForm } from "react-hook-form"

import type {
  RemoveUserFromGroupPartiesGroupGroupApiIdRemoveMemberUserApiIdPostError,
  UserUnlinked,
} from "../../client"
import {
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  listGroupsPartiesGroupsGetQueryKey,
  listLettersLettersLettersGetQueryKey,
  readGroupPartiesGroupGroupApiIdGetQueryKey,
  readUserMePartiesMeGetOptions,
  removeUserFromGroupPartiesGroupGroupApiIdRemoveMemberUserApiIdPostMutation,
} from "../../client/@tanstack/react-query.gen"
import useCustomToast from "../../hooks/useCustomToast"
import { useSubmitOnce } from "../../hooks/useSubmitOnce"
import { isGroupLetterDetailQuery } from "../../util/letterQueryCache"
import { formatApiErrorDetail } from "../../util/misc"

// Axios leaves timeout at 0, so a hung remove never rejects and isSaving stays
// true. This write is a small JSON body; uploads keep the longer proxy window.
const REMOVE_MEMBER_TIMEOUT_MS = 20_000

interface RemoveMemberConfirmationProps {
  groupId: string
  member: UserUnlinked
  isOpen: boolean
  onClose: () => void
}

function RemoveMemberConfirmation({
  groupId,
  member,
  isOpen,
  onClose,
}: RemoveMemberConfirmationProps) {
  const queryClient = useQueryClient()
  const router = useRouter()
  const showToast = useCustomToast()
  // Subscribe so listGroups invalidation keys track /me. getQueryData alone
  // never re-renders this dialog when the cache is overwritten.
  const { data: currentUser } = useQuery({
    ...readUserMePartiesMeGetOptions(),
  })
  const {
    handleSubmit,
    formState: { isSubmitting },
  } = useForm()

  const mutation = useMutation({
    ...removeUserFromGroupPartiesGroupGroupApiIdRemoveMemberUserApiIdPostMutation(),
    onSuccess: () => {
      showToast(
        "Success!",
        `${member.name || member.email} was removed from the group.`,
        "success",
      )
      onClose()
    },
    onError: (
      err: AxiosError<RemoveUserFromGroupPartiesGroupGroupApiIdRemoveMemberUserApiIdPostError>,
    ) => {
      showToast(
        "Couldn't remove member",
        formatApiErrorDetail(err.response?.data?.detail),
        "error",
      )
    },
    onSettled: async () => {
      queryClient.invalidateQueries({
        queryKey: readGroupPartiesGroupGroupApiIdGetQueryKey({
          path: { group_api_id: groupId },
        }),
      })
      if (currentUser) {
        queryClient.invalidateQueries({
          queryKey: listGroupsPartiesGroupsGetQueryKey({
            query: { user_api_id: currentUser.api_identifier },
          }),
        })
      }
      // Removing a member also drops them from in-progress/upcoming letter
      // participants (participant_count / required_responders). Home and group
      // Loops cards use list queries with a 30s staleTime; without this they
      // keep the old reply progress until the cache expires.
      queryClient.invalidateQueries({
        queryKey: listLettersLettersLettersGetQueryKey({
          query: { group_api_id: groupId },
        }),
      })
      queryClient.invalidateQueries({
        queryKey: listDashboardLettersLettersLettersDashboardGetQueryKey(),
      })
      // Loop detail (LoopReplyTracker roster) is cached under readLetter; without
      // this soft-nav back into a warmed letter keeps the removed member visible
      // until the cache expires.
      queryClient.invalidateQueries({
        predicate: (query) =>
          isGroupLetterDetailQuery(query.queryKey, groupId, query.state.data),
      })
      router.invalidate()
      await queryClient.refetchQueries({
        queryKey: readGroupPartiesGroupGroupApiIdGetQueryKey({
          path: { group_api_id: groupId },
        }),
      })
    },
  })

  const submitOnce = useSubmitOnce()

  const onSubmit = async () => {
    await submitOnce.run(async () => {
      try {
        await mutation.mutateAsync({
          path: {
            group_api_id: groupId,
            user_api_id: member.api_identifier,
          },
          timeout: REMOVE_MEMBER_TIMEOUT_MS,
        })
      } catch {
        // onError already toasts. Swallow so handleSubmit clears isSubmitting
        // and Cancel unlocks after a hang/timeout.
      }
    })
  }

  const isSaving = isSubmitting || mutation.isPending || submitOnce.pending
  const memberLabel = member.name || member.email

  return (
    <AlertDialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open && !isSaving) onClose()
      }}
    >
      <AlertDialogContent>
        <form onSubmit={handleSubmit(onSubmit)}>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove member?</AlertDialogTitle>
            <AlertDialogDescription>
              <span className="font-medium text-foreground">{memberLabel}</span>{" "}
              will be removed from the group. They will no longer receive new
              loops or be able to access group content. This action cannot be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={onClose}
              disabled={isSaving}
              type="button"
            >
              Cancel
            </Button>
            <Button variant="destructive" type="submit" disabled={isSaving}>
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              Remove
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export default RemoveMemberConfirmation
