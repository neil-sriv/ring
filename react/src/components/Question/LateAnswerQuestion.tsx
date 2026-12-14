import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { AxiosError } from "axios"
import { Loader2 } from "lucide-react"
import { useState } from "react"
import {
  type PublicLetter,
  type PublicQuestion,
  type UpsertResponseQuestionsQuestionQuestionApiIdUpsertResponsePostError,
  upsertResponseQuestionsQuestionQuestionApiIdUpsertResponsePost,
} from "../../client"
import {
  listDashboardLettersLettersLettersDashboardGetQueryKey,
  listLettersLettersLettersGetQueryKey,
  readLetterLettersLetterLetterApiIdGetQueryKey,
} from "../../client/@tanstack/react-query.gen"
import { useAutoResizeTextarea } from "../../hooks/useAutoResizeTextarea"
import { useCurrentUserQuery } from "../../hooks/useCurrentUserQuery"
import useCustomToast from "../../hooks/useCustomToast"
import { useSubmitOnce } from "../../hooks/useSubmitOnce"
import { formatApiErrorDetail } from "../../util/misc"
import { MeQueryErrorBanner } from "../Common/MeQueryErrorBanner"

// Axios leaves timeout at 0, so a hung late-answer submit never rejects and
// isSaving stays true. This write is a small JSON body; uploads keep the
// longer proxy window.
const LATE_ANSWER_TIMEOUT_MS = 20_000

interface LateAnswerQuestionProps {
  question: PublicQuestion
  loopApiId: string
}

function LateAnswerQuestion({
  question,
  loopApiId,
}: LateAnswerQuestionProps): JSX.Element {
  const queryClient = useQueryClient()
  // Subscribe so late-answer UI tracks /me (e.g. after profile save). getQueryData
  // alone never re-renders this component when the cache is overwritten.
  const { currentUser, isFetching, refetch, showMeRetry, isMePending } =
    useCurrentUserQuery()
  const showToast = useCustomToast()
  const [responseText, setResponseText] = useState("")
  const textareaRef = useAutoResizeTextarea(responseText)
  const submitOnce = useSubmitOnce()

  const mutation = useMutation({
    mutationFn: async ({
      text,
      questionApiId,
      participantApiId,
      timeout,
    }: {
      text: string
      questionApiId: string
      participantApiId: string
      timeout: number
    }) => {
      await upsertResponseQuestionsQuestionQuestionApiIdUpsertResponsePost({
        path: { question_api_id: questionApiId },
        body: {
          response_text: text,
          participant_api_identifier: participantApiId,
        },
        timeout,
        throwOnError: true,
      })
    },
    onSuccess: () => {
      showToast("Success!", "Your late answer has been submitted.", "success")
      setResponseText("")
      const letterQueryKey = readLetterLettersLetterLetterApiIdGetQueryKey({
        path: { letter_api_id: loopApiId },
      })
      queryClient.invalidateQueries({
        queryKey: letterQueryKey,
      })
      // Home / group Loops cards use list queries with a 30s staleTime; without
      // this, published contributor counts and unanswered badges stay wrong until
      // the cache expires (same class of bug as DraftQuestion / EditLoop).
      queryClient.invalidateQueries({
        queryKey: listDashboardLettersLettersLettersDashboardGetQueryKey(),
      })
      const letter = queryClient.getQueryData<PublicLetter>(letterQueryKey)
      if (letter?.group.api_identifier) {
        queryClient.invalidateQueries({
          queryKey: listLettersLettersLettersGetQueryKey({
            query: { group_api_id: letter.group.api_identifier },
          }),
        })
      }
    },
    onError: (
      err: AxiosError<UpsertResponseQuestionsQuestionQuestionApiIdUpsertResponsePostError>,
    ) => {
      showToast(
        "Something went wrong.",
        formatApiErrorDetail(
          err.response?.data?.detail,
          "Failed to submit late answer. Please try again.",
        ),
        "error",
      )
    },
  })

  if (showMeRetry) {
    return (
      <div className="my-5">
        <MeQueryErrorBanner
          className="mb-0"
          onRetry={() => {
            void refetch()
          }}
          isRetrying={isFetching}
          description="Retry to answer this question."
        />
      </div>
    )
  }

  if (isMePending || !currentUser) {
    return <div className="my-5 text-sm text-muted-foreground">Loading...</div>
  }

  const hasResponded = question.responses.some(
    (response) =>
      response.participant.api_identifier === currentUser.api_identifier,
  )

  if (hasResponded) {
    return <></>
  }

  const isSaving = mutation.isPending || submitOnce.pending

  const handleResponseChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setResponseText(e.target.value)
  }

  const handleSubmit = async () => {
    if (!responseText.trim()) {
      showToast("Error", "Please enter your answer before submitting.", "error")
      return
    }
    await submitOnce.run(async () => {
      try {
        await mutation.mutateAsync({
          text: responseText,
          questionApiId: question.api_identifier,
          participantApiId: currentUser.api_identifier,
          timeout: LATE_ANSWER_TIMEOUT_MS,
        })
      } catch {
        // onError already toasts. Swallow so Submit unlocks after a
        // hang/timeout.
      }
    })
  }

  return (
    <div className="my-5 rounded-lg border bg-muted/50 p-4 sm:p-5">
      <div className="space-y-1">
        {question.author != null && (
          <p className="text-xs text-muted-foreground">
            {question.author.name} asked:
          </p>
        )}
        <h3 className="font-display text-base font-medium leading-relaxed">
          {question.question_text}
        </h3>
      </div>

      <div className="mb-3 mt-4">
        <Textarea
          ref={textareaRef}
          value={responseText}
          onChange={handleResponseChange}
          placeholder="Add your late answer here..."
          className="min-h-[100px] overflow-hidden resize-none"
          disabled={isSaving}
        />
      </div>

      <Button
        onClick={handleSubmit}
        disabled={isSaving || !responseText.trim()}
      >
        {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
        {isSaving ? "Submitting..." : "Submit Late Answer"}
      </Button>
    </div>
  )
}

export default LateAnswerQuestion
