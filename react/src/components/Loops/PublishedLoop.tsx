import { Button } from "@/components/ui/button"
import { useQuery } from "@tanstack/react-query"
import { Loader2 } from "lucide-react"
import { useState } from "react"
import type { PublicLetter } from "../../client"
import { readUserMePartiesMeGetOptions } from "../../client/@tanstack/react-query.gen"
import { questionsInDisplayOrder } from "../../util/questionOrder"
import LateAnswerQuestion from "../Question/LateAnswerQuestion"
import PublishedQuestion from "../Question/PublishedQuestion"

function PublishedLoop({ loop }: { loop: PublicLetter }) {
  const [showLateAnswers, setShowLateAnswers] = useState(false)
  // Subscribe so the Late Answers banner updates when /me is refetched or
  // overwritten in cache. getQueryData alone never re-renders this view.
  // Do not block the published letter body on /me — a failed or pending
  // profile fetch used to leave this page stuck on "Loading...".
  const {
    data: currentUser,
    isPending,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    ...readUserMePartiesMeGetOptions(),
  })

  const questions = questionsInDisplayOrder(loop.questions)

  // Get questions the user hasn't answered (needs /me to match responses).
  const unansweredQuestions = currentUser
    ? questions.filter((question) => {
        return !question.responses.some(
          (response) =>
            response.participant.api_identifier === currentUser.api_identifier,
        )
      })
    : []

  const hasUnansweredQuestions = unansweredQuestions.length > 0
  // Keep Retry visible across an in-flight refetch (button shows Retrying…).
  const showMeRetry = isError && !currentUser

  return (
    <div className="w-full">
      {showMeRetry && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/25 bg-destructive/10 p-4">
          <div>
            <p className="text-sm font-semibold">Couldn't load your profile</p>
            <p className="text-sm text-muted-foreground">
              The letter below is still available. Retry to check for late
              answers.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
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
        </div>
      )}

      {isPending && !currentUser && !isError && (
        <div className="mb-6 text-sm text-muted-foreground">
          Checking for late answers…
        </div>
      )}

      {/* Late Answers Toggle */}
      {hasUnansweredQuestions && (
        <div className="mb-6 rounded-lg border border-info/25 bg-info/10 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold">Late Answers Available</p>
              <p className="text-sm text-muted-foreground">
                You have {unansweredQuestions.length} question
                {unansweredQuestions.length !== 1 ? "s" : ""} you haven't
                answered yet.
              </p>
            </div>
            <Button
              variant={showLateAnswers ? "default" : "outline"}
              onClick={() => setShowLateAnswers(!showLateAnswers)}
            >
              {showLateAnswers ? "Hide Late Answers" : "Show Late Answers"}
            </Button>
          </div>
        </div>
      )}

      {/* Late Answer Questions */}
      {showLateAnswers && hasUnansweredQuestions && (
        <div className="mb-6">
          <p className="mb-4 text-base font-semibold">
            Questions You Haven't Answered
          </p>
          {unansweredQuestions.map((question) => (
            <LateAnswerQuestion
              key={question.api_identifier}
              question={question}
              loopApiId={loop.api_identifier}
            />
          ))}
        </div>
      )}

      {/* All Questions (Published) */}
      <div>
        <p className="mb-4 text-base font-semibold">
          All Questions and Responses
        </p>
        {questions.map((question) => (
          <PublishedQuestion
            question={question}
            key={question.api_identifier}
            letterSendAt={loop.send_at}
          />
        ))}
      </div>
    </div>
  )
}

export default PublishedLoop
