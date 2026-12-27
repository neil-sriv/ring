import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useForm } from "react-hook-form"

import type { AxiosError } from "axios"
import { deleteUserMePartiesMeDelete } from "../../client"
import { readUserMePartiesMeGetQueryKey } from "../../client/@tanstack/react-query.gen"
import useAuth from "../../hooks/useAuth"
import useCustomToast from "../../hooks/useCustomToast"
import { useSubmitOnce } from "../../hooks/useSubmitOnce"
import { formatApiErrorDetail } from "../../util/misc"

// Axios leaves timeout at 0, so a hung delete never rejects and isSaving
// stays true. This write is a small JSON body; uploads keep the longer
// proxy window.
const DELETE_ACCOUNT_TIMEOUT_MS = 20_000

interface DeleteProps {
  isOpen: boolean
  onClose: () => void
}

const DeleteConfirmation = ({ isOpen, onClose }: DeleteProps) => {
  const queryClient = useQueryClient()
  const showToast = useCustomToast()
  const {
    handleSubmit,
    formState: { isSubmitting },
  } = useForm()
  const { logout } = useAuth()

  // Account deletion is not implemented yet (API returns 501). Always
  // throwOnError so failures surface as errors instead of a false
  // "deleted" success that logs the user out.
  const mutation = useMutation({
    mutationFn: async () => {
      const { data } = await deleteUserMePartiesMeDelete({
        throwOnError: true,
        timeout: DELETE_ACCOUNT_TIMEOUT_MS,
      })
      return data
    },
    onSuccess: () => {
      showToast(
        "Success",
        "Your account has been successfully deleted.",
        "success",
      )
      logout()
      queryClient.clear()
      onClose()
    },
    onError: (err: AxiosError<{ detail?: unknown }>) => {
      showToast(
        "Couldn't delete account",
        formatApiErrorDetail(err.response?.data?.detail),
        "error",
      )
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: readUserMePartiesMeGetQueryKey(),
      })
    },
  })

  const submitOnce = useSubmitOnce()

  const onSubmit = async () => {
    await submitOnce.run(async () => {
      try {
        await mutation.mutateAsync()
      } catch {
        // onError already toasts. Swallow so handleSubmit clears isSubmitting
        // and Cancel unlocks after a hang/timeout.
      }
    })
  }

  const isSaving = isSubmitting || mutation.isPending || submitOnce.pending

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
            <AlertDialogTitle>Confirmation Required</AlertDialogTitle>
            <AlertDialogDescription>
              All your account data will be{" "}
              <strong>permanently deleted.</strong> If you are sure, please
              click <strong>"Confirm"</strong> to proceed. This action cannot be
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
              Confirm
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export default DeleteConfirmation
