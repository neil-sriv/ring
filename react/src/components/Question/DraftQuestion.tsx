import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import type { AxiosError } from "axios"
import { Check, Loader2, Trash2 } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import {
  type DeleteQuestionQuestionsQuestionQuestionApiIdDeleteError,
  type LetterStatus,
  type PublicLetter,
  type PublicQuestion,
  type ResponseWithParticipant,
  deleteImageResponsesResponseResponseApiIdDeleteImageDelete,
  uploadImageQuestionsQuestionQuestionApiIdUploadImagePost,
  upsertResponseQuestionsQuestionQuestionApiIdUpsertResponsePost,
} from "../../client"
import {
  deleteQuestionQuestionsQuestionQuestionApiIdDeleteMutation,
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  listLettersLettersLettersGetQueryKey,
  readLetterLettersLetterLetterApiIdGetQueryKey,
} from "../../client/@tanstack/react-query.gen"
import { useAutoResizeTextarea } from "../../hooks/useAutoResizeTextarea"
import { useCurrentUserQuery } from "../../hooks/useCurrentUserQuery"
import useCustomToast from "../../hooks/useCustomToast"
import { useSubmitOnce } from "../../hooks/useSubmitOnce"
import { formatApiErrorDetail } from "../../util/misc"
import {
  REQUEST_TIMEOUT_MS,
  UPLOAD_REQUEST_TIMEOUT_MS,
} from "../../util/requestTimeout"
import { MeQueryErrorBanner } from "../Common/MeQueryErrorBanner"
import {
  S3Image,
  S3Video,
  SingleUploadImage,
} from "../Common/SingleUploadImage"
import { LateQuestionBadge } from "./LateQuestionBadge"

// Axios leaves timeout at 0, so a hung delete never rejects and isDeleting
// stays true. This write is a small JSON body; uploads keep the longer
// proxy window.
const DELETE_QUESTION_TIMEOUT_MS = 20_000

type ResponseBlockProps = {
  uploadFunction: (file: File) => Promise<void>
  onUploadsComplete?: (successCount: number) => void
  deleteImage: (s3Url: string) => Promise<void>
  questionApiId: string
  response?: ResponseWithParticipant
  submitResponse: (responseText: string) => Promise<void>
  readOnly?: boolean
}

type DraftSaveStatus = "idle" | "saving" | "saved" | "error"

function DraftSaveStatusLine({ status }: { status: DraftSaveStatus }) {
  switch (status) {
    case "idle":
      return null
    case "saving":
      return (
        <div
          className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Saving...
        </div>
      )
    case "saved":
      return (
        <div
          className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground"
          role="status"
          aria-live="polite"
        >
          <Check className="h-3.5 w-3.5 text-success" />
          Saved
        </div>
      )
    case "error":
      return (
        <div
          className="mt-1.5 flex items-center gap-1.5 text-xs text-destructive"
          role="status"
          aria-live="polite"
        >
          Couldn't save
        </div>
      )
    default: {
      const _exhaustive: never = status
      return _exhaustive
    }
  }
}

function ResponseBlock(props: ResponseBlockProps) {
  const [responseText, setResponseText] = useState(
    props.response?.response_text ?? "",
  )
  const [saveStatus, setSaveStatus] = useState<DraftSaveStatus>("idle")
  const debounceTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const savingStartTimeRef = useRef<number | null>(null)
  const lastSavedTextRef = useRef(props.response?.response_text ?? "")
  const responseTextRef = useRef(responseText)
  const saveSeqRef = useRef(0)
  // Upserts must not overlap: an older in-flight POST can overwrite a newer
  // answer on the server. Keep the latest text and flush once free.
  const saveInFlightRef = useRef(false)
  const queuedSaveRef = useRef<{
    text: string
    showStatus: boolean
  } | null>(null)
  const submitResponseRef = useRef(props.submitResponse)
  const showToast = useCustomToast()
  const textareaRef = useAutoResizeTextarea(responseText)

  responseTextRef.current = responseText
  submitResponseRef.current = props.submitResponse

  // Don't clobber in-progress typing when letter props refresh.
  useEffect(() => {
    const nextText = props.response?.response_text ?? ""
    if (responseTextRef.current !== lastSavedTextRef.current) {
      return
    }
    setResponseText(nextText)
    lastSavedTextRef.current = nextText
  }, [props.response?.response_text])

  const runSaveQueue = async () => {
    if (saveInFlightRef.current) {
      return
    }
    saveInFlightRef.current = true

    try {
      while (queuedSaveRef.current) {
        const job = queuedSaveRef.current
        queuedSaveRef.current = null

        if (job.text === lastSavedTextRef.current) {
          // Already on the server (e.g. the user typed back to the saved text
          // while an earlier attempt was in flight) — resolve the spinner
          // instead of leaving "Saving..." on screen forever.
          if (job.showStatus && !queuedSaveRef.current) {
            setSaveStatus(
              responseTextRef.current === job.text ? "saved" : "idle",
            )
          }
          continue
        }

        const seq = ++saveSeqRef.current
        if (job.showStatus) {
          savingStartTimeRef.current = Date.now()
          setSaveStatus("saving")
        }

        try {
          await submitResponseRef.current(job.text)
          if (saveSeqRef.current === seq) {
            lastSavedTextRef.current = job.text
          }
        } catch (error) {
          // Newer text is already queued, so retry that instead of reporting a
          // terminal failure for text the user has moved past. Dropping the
          // queue here would strand the newest answer unsaved with the spinner
          // still showing.
          if (queuedSaveRef.current) {
            continue
          }
          const axiosError = error as AxiosError<{ detail?: unknown }>
          if (job.showStatus) {
            showToast(
              "Error!",
              formatApiErrorDetail(
                axiosError.response?.data?.detail,
                "Failed to save answer.",
              ),
              "error",
            )
            if (
              saveSeqRef.current === seq &&
              responseTextRef.current === job.text
            ) {
              setSaveStatus("error")
            }
          }
          throw error
        }

        if (!job.showStatus) {
          continue
        }

        // Ensure saving animation shows for at least 250ms
        const elapsed = Date.now() - (savingStartTimeRef.current || 0)
        const remainingTime = Math.max(0, 250 - elapsed)
        if (remainingTime > 0) {
          await new Promise((resolve) => setTimeout(resolve, remainingTime))
        }
        if (
          saveSeqRef.current === seq &&
          responseTextRef.current === job.text &&
          !queuedSaveRef.current
        ) {
          setSaveStatus("saved")
        }
      }
    } finally {
      saveInFlightRef.current = false
      if (queuedSaveRef.current) {
        void runSaveQueue().catch(() => {
          // Error toast + status handled inside the queued job when showStatus.
        })
      }
    }
  }

  const persistResponse = (
    newValue: string,
    { showStatus }: { showStatus: boolean },
  ) => {
    if (
      newValue === lastSavedTextRef.current &&
      !saveInFlightRef.current &&
      !queuedSaveRef.current
    ) {
      return
    }

    const prev = queuedSaveRef.current
    queuedSaveRef.current = {
      text: newValue,
      showStatus: showStatus || (prev?.showStatus ?? false),
    }
    if (showStatus) {
      savingStartTimeRef.current = Date.now()
      setSaveStatus("saving")
    }
    void runSaveQueue().catch(() => {
      // Error toast + status handled inside runSaveQueue when showStatus.
    })
  }

  const flushPendingSave = () => {
    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current)
      debounceTimeoutRef.current = null
    }
    const pending = responseTextRef.current
    if (pending === lastSavedTextRef.current && !queuedSaveRef.current) {
      return
    }
    persistResponse(pending, { showStatus: false })
  }
  const flushPendingSaveRef = useRef(flushPendingSave)
  flushPendingSaveRef.current = flushPendingSave

  const handleResponseChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newValue = e.target.value
    setResponseText(newValue)
    setSaveStatus(newValue === lastSavedTextRef.current ? "saved" : "idle")

    // Clear existing timeout
    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current)
    }

    // Set new timeout for debounced save
    debounceTimeoutRef.current = setTimeout(() => {
      persistResponse(newValue, { showStatus: true })
    }, 1000) // 1 second debounce
  }

  // Flush pending debounce on navigate away or tab close — clearing alone
  // previously dropped unsaved draft text typed within the debounce window.
  useEffect(() => {
    const onPageHide = () => {
      flushPendingSaveRef.current()
    }
    window.addEventListener("pagehide", onPageHide)
    return () => {
      window.removeEventListener("pagehide", onPageHide)
      flushPendingSaveRef.current()
    }
  }, [])

  const isSaving = saveStatus === "saving"

  return (
    <div className="mt-4 space-y-3">
      <div>
        <Textarea
          ref={textareaRef}
          value={responseText}
          onChange={handleResponseChange}
          disabled={props.readOnly}
          placeholder={isSaving ? "Saving..." : "Type your response..."}
          className={`overflow-hidden resize-none transition-opacity duration-200 ${
            isSaving ? "opacity-70" : "opacity-100"
          }`}
        />
        {!props.readOnly && <DraftSaveStatusLine status={saveStatus} />}
      </div>
      {!props.readOnly && (
        <SingleUploadImage
          onUpdateFile={props.uploadFunction}
          onUploadsComplete={props.onUploadsComplete}
          name={props.questionApiId}
        />
      )}
      {props.response?.images.map((image) => {
        return image.media_type === "image" ? (
          <S3Image
            s3Key={image.s3_url}
            alt="response"
            key={image.s3_url}
            handleDelete={() => props.deleteImage(image.s3_url)}
          />
        ) : (
          <S3Video
            s3Key={image.s3_url}
            key={image.s3_url}
            handleDelete={() => props.deleteImage(image.s3_url)}
          />
        )
      })}
    </div>
  )
}

function invalidateDashboardAndGroupLetterLists(
  queryClient: QueryClient,
  letter: PublicLetter | undefined,
): void {
  queryClient.invalidateQueries({
    queryKey: listDashboardLettersLettersLettersDashboardGetQueryKey(),
  })
  if (letter?.group.api_identifier) {
    queryClient.invalidateQueries({
      queryKey: listLettersLettersLettersGetQueryKey({
        query: { group_api_id: letter.group.api_identifier },
      }),
    })
  }
}

function DraftQuestion({
  question,
  loopApiId,
  readOnly = false,
  isGroupAdmin = false,
  letterStatus,
}: {
  question: PublicQuestion
  loopApiId: string
  readOnly?: boolean
  isGroupAdmin?: boolean
  letterStatus: LetterStatus
}): JSX.Element {
  const queryClient = useQueryClient()
  // Subscribe so response matching, author checks, and optimistic participant
  // fields stay correct if /me is rewritten mid-session (e.g. impersonation).
  // getQueryData alone never re-renders this question card.
  const { currentUser, isFetching, refetch, showMeRetry, isMePending } =
    useCurrentUserQuery()
  const showToast = useCustomToast()
  const [deleteOpen, setDeleteOpen] = useState(false)
  // Multi-file upload calls newHandleUpload once per file before `question`
  // re-renders, so the prop still looks unanswered. Remember that we already
  // invalidated lists for this question's first response.
  const didInvalidateListsForFirstResponseRef = useRef(false)
  // Parent-level guard against overlapping deletes for the same S3 key.
  const deletingImageUrlsRef = useRef(new Set<string>())
  const deleteOnce = useSubmitOnce()

  const deleteMutation = useMutation({
    ...deleteQuestionQuestionsQuestionQuestionApiIdDeleteMutation(),
    onSuccess: () => {
      showToast("Success!", "Question deleted successfully.", "success")
      queryClient.invalidateQueries({
        queryKey: readLetterLettersLetterLetterApiIdGetQueryKey({
          path: { letter_api_id: loopApiId },
        }),
      })
      // Home / group Loops cards use list queries with a 30s staleTime; without
      // this, unanswered counts stay wrong until the cache expires.
      invalidateDashboardAndGroupLetterLists(
        queryClient,
        queryClient.getQueryData<PublicLetter>(
          readLetterLettersLetterLetterApiIdGetQueryKey({
            path: { letter_api_id: loopApiId },
          }),
        ),
      )
    },
    onError: (
      error: AxiosError<DeleteQuestionQuestionsQuestionQuestionApiIdDeleteError>,
    ) => {
      showToast(
        "Something went wrong.",
        formatApiErrorDetail(error.response?.data?.detail),
        "error",
      )
    },
  })

  if (showMeRetry) {
    return (
      <div className="my-4 space-y-3">
        {question.author != null && (
          <p className="text-xs text-muted-foreground">
            {question.author.name} asked:
          </p>
        )}
        <h3 className="font-display text-base font-medium leading-relaxed">
          {question.question_text}
        </h3>
        <MeQueryErrorBanner
          className="mb-0"
          onRetry={() => {
            void refetch()
          }}
          isRetrying={isFetching}
          description="Retry to answer or edit this question."
        />
      </div>
    )
  }

  if (isMePending || !currentUser) {
    return <div className="text-sm text-muted-foreground">loading...</div>
  }
  const response = question.responses.find(
    (response) =>
      response.participant.api_identifier === currentUser.api_identifier,
  )

  const isAuthor =
    question.author?.api_identifier === currentUser.api_identifier
  const canDelete =
    (isAuthor || isGroupAdmin) &&
    question.responses.length === 0 &&
    letterStatus !== "SENT"

  const isDeleting = deleteMutation.isPending || deleteOnce.pending

  const handleDelete = () =>
    deleteOnce.run(async () => {
      try {
        await deleteMutation.mutateAsync({
          path: { question_api_id: question.api_identifier },
          timeout: DELETE_QUESTION_TIMEOUT_MS,
        })
        setDeleteOpen(false)
      } catch {
        // onError already toasts. Swallow so Delete unlocks after a
        // hang/timeout.
      }
    })

  const letterQueryKey = readLetterLettersLetterLetterApiIdGetQueryKey({
    path: { letter_api_id: loopApiId },
  })

  const handleUpsert = async (responseText: string): Promise<void> => {
    // First response for this question moves Home "Waiting on you" counts;
    // later text edits do not. Skip list invalidation on edit so debounced
    // autosave does not refetch the dashboard on every keystroke flush.
    const isFirstResponseForUser =
      !didInvalidateListsForFirstResponseRef.current &&
      !question.responses.some(
        (r) => r.participant.api_identifier === currentUser.api_identifier,
      )

    const { data: updatedQuestion } =
      await upsertResponseQuestionsQuestionQuestionApiIdUpsertResponsePost({
        path: { question_api_id: question.api_identifier },
        body: {
          response_text: responseText,
          participant_api_identifier: currentUser.api_identifier,
        },
        // Hung upserts left "Saving..." forever (axios timeout defaults to 0).
        timeout: REQUEST_TIMEOUT_MS,
        throwOnError: true,
      })

    // Keep letter cache in sync so navigate-away → return within staleTime
    // still shows the saved text (debounce and unmount flush).
    let didPatch = false
    queryClient.setQueryData<PublicLetter>(letterQueryKey, (oldData) => {
      if (!oldData) {
        return oldData
      }

      return {
        ...oldData,
        questions: oldData.questions.map((q) => {
          if (q.api_identifier !== question.api_identifier) {
            return q
          }

          const existingIdx = q.responses.findIndex(
            (r) => r.participant.api_identifier === currentUser.api_identifier,
          )
          if (existingIdx >= 0) {
            const responses = [...q.responses]
            responses[existingIdx] = {
              ...responses[existingIdx],
              response_text: responseText,
            }
            didPatch = true
            return { ...q, responses }
          }

          // Upsert returns ResponseUnlinked (no participant). Require both an
          // unknown id and matching text so we don't attach another member's
          // response to currentUser when the letter cache lags the payload.
          const knownIds = new Set(q.responses.map((r) => r.api_identifier))
          const created = updatedQuestion?.responses.find(
            (r) =>
              !knownIds.has(r.api_identifier) &&
              r.response_text === responseText,
          )
          if (!created) {
            return q
          }

          didPatch = true
          return {
            ...q,
            responses: [
              ...q.responses,
              {
                ...created,
                participant: {
                  email: currentUser.email,
                  name: currentUser.name,
                  api_identifier: currentUser.api_identifier,
                  admin: currentUser.admin,
                },
                images: [],
              },
            ],
          }
        }),
      }
    })

    if (!didPatch) {
      await queryClient.invalidateQueries({ queryKey: letterQueryKey })
    }

    if (isFirstResponseForUser) {
      // Home dashboard / group Loops list use 30s staleTime; without this the
      // card stays under "Waiting on you" until the cache expires (#421/#423).
      didInvalidateListsForFirstResponseRef.current = true
      invalidateDashboardAndGroupLetterLists(
        queryClient,
        queryClient.getQueryData<PublicLetter>(letterQueryKey),
      )
    }
  }

  const newHandleUpload = async (file: File) => {
    // :upload_image creates an empty response when none exists, which Home
    // counts as answered. Invalidate lists only for that first response, not
    // on later files (the ref covers the rest of one multi-file picker).
    const isFirstResponseForUser =
      !didInvalidateListsForFirstResponseRef.current &&
      !question.responses.some(
        (r) => r.participant.api_identifier === currentUser.api_identifier,
      )
    try {
      await uploadImageQuestionsQuestionQuestionApiIdUploadImagePost({
        path: { question_api_id: question.api_identifier },
        body: {
          response_image: file,
        },
        timeout: UPLOAD_REQUEST_TIMEOUT_MS,
        throwOnError: true,
      })
      queryClient.invalidateQueries({
        queryKey: readLetterLettersLetterLetterApiIdGetQueryKey({
          path: { letter_api_id: loopApiId },
        }),
      })
      if (isFirstResponseForUser) {
        didInvalidateListsForFirstResponseRef.current = true
        invalidateDashboardAndGroupLetterLists(
          queryClient,
          queryClient.getQueryData<PublicLetter>(letterQueryKey),
        )
      }
    } catch (error) {
      const axiosError = error as AxiosError<{ detail?: unknown }>
      showToast(
        "Error!",
        formatApiErrorDetail(
          axiosError.response?.data?.detail,
          "Failed to upload image.",
        ),
        "error",
      )
      throw error
    }
  }

  const handleUploadsComplete = (successCount: number) => {
    showToast(
      "Success!",
      successCount === 1
        ? "Image uploaded successfully."
        : `${successCount} images uploaded successfully.`,
      "success",
    )
  }

  const handleDeleteImage = async (s3Url: string) => {
    // Parent-level guard: same URL must not fire overlapping deletes even if
    // the media delete button somehow re-arms before the letter cache updates.
    if (deletingImageUrlsRef.current.has(s3Url)) {
      return
    }
    deletingImageUrlsRef.current.add(s3Url)

    try {
      // Await the API before updating the letter cache so the media delete
      // button can show a disabled/spinner state (optimistic removal raced
      // rapid double-clicks and could fire two DELETEs for one image).
      await deleteImageResponsesResponseResponseApiIdDeleteImageDelete({
        path: { response_api_id: response!.api_identifier },
        query: {
          s3_url: s3Url,
        },
        timeout: REQUEST_TIMEOUT_MS,
        throwOnError: true,
      })

      queryClient.setQueryData(
        readLetterLettersLetterLetterApiIdGetQueryKey({
          path: { letter_api_id: loopApiId },
        }),
        (oldData: any) => {
          if (!oldData) return oldData

          const updatedData = JSON.parse(JSON.stringify(oldData))

          updatedData.questions = updatedData.questions.map((q: any) => {
            if (q.api_identifier === question.api_identifier) {
              q.responses = q.responses.map((r: any) => {
                if (
                  r.participant.api_identifier === currentUser.api_identifier
                ) {
                  r.images = r.images.filter((img: any) => img.s3_url !== s3Url)
                }
                return r
              })
            }
            return q
          })

          return updatedData
        },
      )

      showToast("Success!", "Image deleted successfully.", "success")
    } catch (error) {
      queryClient.invalidateQueries({
        queryKey: readLetterLettersLetterLetterApiIdGetQueryKey({
          path: { letter_api_id: loopApiId },
        }),
      })

      const axiosError = error as AxiosError<{ detail?: unknown }>
      showToast(
        "Error!",
        formatApiErrorDetail(
          axiosError.response?.data?.detail,
          "Failed to delete image.",
        ),
        "error",
      )
    } finally {
      deletingImageUrlsRef.current.delete(s3Url)
    }
  }

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          {question.author != null && (
            <p className="text-xs text-muted-foreground">
              {question.author.name} asked:
            </p>
          )}
          <h3 className="flex flex-wrap items-center gap-x-2 gap-y-1 font-display text-lg font-medium leading-relaxed">
            <span className="min-w-0 break-words">
              {question.question_text}
            </span>
            {question.added_late && <LateQuestionBadge />}
          </h3>
        </div>
        {canDelete && (
          <Button
            variant="ghost"
            size="sm"
            className="shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Delete
          </Button>
        )}
      </div>
      <ResponseBlock
        questionApiId={question.api_identifier}
        response={response}
        submitResponse={handleUpsert}
        uploadFunction={newHandleUpload}
        onUploadsComplete={handleUploadsComplete}
        deleteImage={handleDeleteImage}
        key={question.api_identifier}
        readOnly={readOnly}
      />

      <AlertDialog
        open={deleteOpen}
        onOpenChange={(open) => {
          if (!open && isDeleting) {
            return
          }
          setDeleteOpen(open)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Question</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete this question? This action cannot
              be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                // Radix closes on Action click unless prevented; keep dialog
                // open so the pending spinner stays visible until mutateAsync
                // finishes.
                event.preventDefault()
                void handleDelete()
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={isDeleting}
            >
              {isDeleting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export default DraftQuestion
