import { useCallback } from "react"
import { toast } from "sonner"

type GenericFailureToastTitle =
  | "Something went wrong."
  | "Something went wrong"
  | "Error!"

type NotGenericTitle<T extends string> = T extends GenericFailureToastTitle
  ? never
  : T

type ShowToast = {
  <T extends string>(
    title: NotGenericTitle<T>,
    description: string,
    status: "error",
  ): void
  (title: string, description: string, status: "success"): void
}

const useCustomToast = (): ShowToast => {
  const showToast = useCallback<ShowToast>(
    ((title: string, description: string, status: "success" | "error") => {
      if (status === "success") {
        toast.success(title, { description })
      } else {
        toast.error(title, { description })
      }
    }) as ShowToast,
    [],
  )

  return showToast
}

export default useCustomToast
