import { Button } from "@/components/ui/button"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Loader2 } from "lucide-react"
import { Suspense, lazy, useRef, useState } from "react"
import { toast } from "sonner"
import type { DocumentResponse } from "../../../client"
import {
  getDocumentEndpointNotebookDocumentsDocumentApiIdGetOptions,
  getDocumentEndpointNotebookDocumentsDocumentApiIdGetQueryKey,
  updateDocumentEndpointNotebookDocumentsDocumentApiIdPutMutation,
} from "../../../client/@tanstack/react-query.gen"
import { EditableTitle } from "../../../components/Document/EditableTitle"
import type { NotebookWsStatus } from "../../../components/Document/Editor"
import { REQUEST_TIMEOUT_MS } from "../../../util/requestTimeout"

const SYNC_ERROR_TOAST_COOLDOWN_MS = 10_000

function isListDocumentsQueryKey(queryKey: readonly unknown[]): boolean {
  const first = queryKey[0]
  return (
    typeof first === "object" &&
    first !== null &&
    "_id" in first &&
    (first as { _id: string })._id === "listDocumentsNotebookDocumentsGet"
  )
}

type DocumentLoaderProps = {
  document: DocumentResponse
}

const CollabEditor = lazy(() =>
  import("../../../components/Document/Editor").then((module) => ({
    default: module.CollabEditor,
  })),
)

export const Route = createFileRoute("/_layout/documents/$documentId")({
  loader: async ({ params, context }): Promise<DocumentLoaderProps> => {
    const document = await context.queryClient.ensureQueryData({
      ...getDocumentEndpointNotebookDocumentsDocumentApiIdGetOptions({
        path: {
          document_api_id: params.documentId,
        },
      }),
    })

    return {
      document,
    }
  },
  component: DocumentContent,
})

function DocumentContentLoader() {
  const documentId = Route.useParams().documentId
  const [isSaving, setIsSaving] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [hasSyncError, setHasSyncError] = useState(false)
  const [wsStatus, setWsStatus] = useState<NotebookWsStatus>("connecting")
  const reconnectRef = useRef<(() => void) | null>(null)
  const savingStartTimeRef = useRef<number | null>(null)
  const lastSyncErrorToastAtRef = useRef(0)
  const queryClient = useQueryClient()

  const handleReconnectReady = (reconnect: (() => void) | null) => {
    reconnectRef.current = reconnect
  }

  // Use query data instead of loader data to get real-time updates
  const {
    data: document,
    isLoading: isDocumentLoading,
    isError: isDocumentError,
    error: documentError,
    refetch: refetchDocument,
    isFetching: isDocumentFetching,
  } = useQuery({
    ...getDocumentEndpointNotebookDocumentsDocumentApiIdGetOptions({
      path: { document_api_id: documentId },
    }),
  })

  const updateDocumentMutation = useMutation({
    ...updateDocumentEndpointNotebookDocumentsDocumentApiIdPutMutation(),
    onSuccess: (data) => {
      // Immediate header update without waiting on a detail refetch.
      queryClient.setQueryData(
        getDocumentEndpointNotebookDocumentsDocumentApiIdGetQueryKey({
          path: { document_api_id: documentId },
        }),
        data,
      )
      // Documents tab cards use list queries with a 30s staleTime; the
      // document detail response does not include group_api_id, so match
      // all listDocuments caches by generated query _id.
      queryClient.invalidateQueries({
        predicate: (query) => isListDocumentsQueryKey(query.queryKey),
      })
    },
  })

  const handleSavingChange = (saving: boolean) => {
    if (saving) {
      savingStartTimeRef.current = Date.now()
      setHasSyncError(false)
      setIsSaving(true)
    } else {
      const elapsed = Date.now() - (savingStartTimeRef.current || 0)
      const remainingTime = Math.max(0, 500 - elapsed)

      setTimeout(() => {
        setIsSaving(false)
      }, remainingTime)
    }
  }

  const handleSyncError = () => {
    setHasSyncError(true)
    const now = Date.now()
    if (now - lastSyncErrorToastAtRef.current < SYNC_ERROR_TOAST_COOLDOWN_MS) {
      return
    }
    lastSyncErrorToastAtRef.current = now
    toast.error("Couldn't save document", {
      id: "notebook-sync-error",
      description:
        "Your latest edits could not be saved. Check your connection and try again.",
      duration: 8_000,
    })
  }

  const handleTitleChange = async (newTitle: string) => {
    await updateDocumentMutation.mutateAsync({
      path: {
        document_api_id: documentId,
      },
      body: {
        name: newTitle,
      },
      timeout: REQUEST_TIMEOUT_MS,
    })
  }

  if (isDocumentLoading) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8 md:px-8">
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      </div>
    )
  }

  if (isDocumentError && !document) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8 md:px-8">
        <div className="flex flex-col items-center rounded-lg border border-dashed px-6 py-12 text-center">
          <h3 className="font-display text-lg font-medium">
            Couldn't load document
          </h3>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            {documentError instanceof Error && documentError.message
              ? documentError.message
              : "Something went wrong. Please try again."}
          </p>
          <Button
            variant="outline"
            size="sm"
            className="mt-6"
            onClick={() => refetchDocument()}
            disabled={isDocumentFetching}
          >
            {isDocumentFetching ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Retrying...
              </>
            ) : (
              "Retry"
            )}
          </Button>
        </div>
      </div>
    )
  }

  if (!document) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-8 md:px-8">
        <p className="py-16 text-center text-sm text-muted-foreground">
          Document not found
        </p>
      </div>
    )
  }

  const isReconnecting = wsStatus === "reconnecting"
  const isConnecting = wsStatus === "connecting"

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 md:px-8">
      <header className="border-b pb-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <EditableTitle
              title={document.name}
              onTitleChange={handleTitleChange}
              isLoading={updateDocumentMutation.isPending}
              size="lg"
              textAlign="left"
            />
          </div>
          <div
            className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
            role="status"
            aria-live="polite"
          >
            {isReconnecting ? (
              <>
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-warning" />
                <span className="text-warning">Reconnecting...</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-xs text-warning hover:bg-warning/10 hover:text-warning"
                  onClick={() => reconnectRef.current?.()}
                >
                  Reconnect
                </Button>
              </>
            ) : isConnecting ? (
              <>
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground/60" />
                <span>Connecting...</span>
              </>
            ) : isSaving ? (
              <>
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted-foreground/60" />
                <span>Syncing...</span>
              </>
            ) : isEditing ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60" />
                <span>Editing...</span>
              </>
            ) : hasSyncError ? (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-destructive" />
                <span className="text-destructive">Couldn't save</span>
              </>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                <span>Saved</span>
              </>
            )}
          </div>
        </div>
      </header>
      <div className="mt-2">
        <Suspense
          fallback={
            <div className="flex justify-center py-16">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          }
        >
          <CollabEditor
            docId={documentId}
            legacyContent={document.content}
            onSavingChange={handleSavingChange}
            onEditingChange={setIsEditing}
            onConnectionChange={setWsStatus}
            onReconnectReady={handleReconnectReady}
            onSyncError={handleSyncError}
          />
        </Suspense>
      </div>
    </div>
  )
}

function DocumentContent() {
  const { documentId } = Route.useParams()
  // Route param changes reuse this route component. Reset saving / sync /
  // connection state, and remount the editor, for the document now on screen.
  return <DocumentContentLoader key={documentId} />
}
