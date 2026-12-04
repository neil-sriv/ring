import { useMutation, useQueryClient } from "@tanstack/react-query"
import type { AxiosError } from "axios"
import { Loader2 } from "lucide-react"
import { Suspense, lazy, useCallback, useRef, useState } from "react"
import type { GroupKeyValue } from "../../client"
import { readGroupKeyValuesPartiesGroupGroupApiIdKeyValueGetQueryKey } from "../../client/@tanstack/react-query.gen"
import {
  bulkUpdateGroupKeyValuesPartiesGroupGroupApiIdKeyValueBulkUpdatePost,
  fullReplaceGroupKeyValuesPartiesGroupGroupApiIdKeyValuePut,
} from "../../client/sdk.gen"
import useCustomToast from "../../hooks/useCustomToast"
import { useDebouncedFlush } from "../../hooks/useDebouncedFlush"
import { formatApiErrorDetail } from "../../util/misc"
import { REQUEST_TIMEOUT_MS } from "../../util/requestTimeout"

const ReactJson = lazy(() => import("@microlink/react-json-view"))

type SaveStatus = "idle" | "saving" | "saved" | "error"

const SAVE_DEBOUNCE_MS = 1000

function cloneKeyValues(value: Record<string, unknown>) {
  return structuredClone(value)
}

function sameKeyValues(
  left: Record<string, unknown>,
  right: Record<string, unknown>,
) {
  return JSON.stringify(left) === JSON.stringify(right)
}

// App settings live on the group row. The store autosave must not write them
// or delete keys this editor never loaded.
const APP_SETTING_KEYS = new Set([
  "letter_send_min_responders",
  "letter_send_min_responder_ratio",
])

function withoutAppSettings(value: Record<string, unknown>) {
  const visible: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!APP_SETTING_KEYS.has(key)) {
      visible[key] = entry
    }
  }
  return visible
}

function removedKeys(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
) {
  return Object.keys(previous).filter((key) => !(key in next))
}

function GroupStoreSaveStatus({ status }: { status: SaveStatus }) {
  if (status === "idle") {
    return null
  }

  if (status === "saving") {
    return (
      <p
        className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground"
        role="status"
        aria-live="polite"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Saving...
      </p>
    )
  }

  if (status === "error") {
    return (
      <p
        className="mt-2 text-sm text-destructive"
        role="status"
        aria-live="polite"
      >
        Couldn't save. Edit again to retry.
      </p>
    )
  }

  return (
    <p
      className="mt-2 text-sm text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      Saved
    </p>
  )
}

export function GroupKeyValuesTable({
  keyValues,
  groupApiId,
}: {
  keyValues: GroupKeyValue
  groupApiId: string
}) {
  // State is per group (draft plus save queue). The parent must key this by groupApiId.
  const [editableData, setEditableData] = useState(() =>
    cloneKeyValues(keyValues.key_values),
  )
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("idle")
  // Last successfully persisted snapshot — used to roll back optimistic edits
  // when a save fails (otherwise the editor stays out of sync).
  const lastSavedRef = useRef(cloneKeyValues(keyValues.key_values))
  // Saves must not overlap: an older in-flight response can overwrite a newer
  // edit. Keep the latest payload and flush once free.
  const latestPayloadRef = useRef(cloneKeyValues(keyValues.key_values))
  const saveInFlightRef = useRef(false)
  const pendingFlushRef = useRef(false)
  // Payload currently being saved — becomes lastSaved on success.
  const inFlightPayloadRef = useRef(cloneKeyValues(keyValues.key_values))
  // @microlink/react-json-view (like upstream) ignores later `src` changes;
  // bump key on rollback to remount.
  const [editorKey, setEditorKey] = useState(0)
  const showToast = useCustomToast()
  const queryClient = useQueryClient()

  const addKey = useMutation({
    mutationFn: async (body: {
      groupApiId: string
      next: Record<string, unknown>
      removed: string[]
    }) => {
      // Merge-write the editor snapshot (nulls included). Then delete only
      // keys this editor had and removed, so keys it never loaded stay.
      await fullReplaceGroupKeyValuesPartiesGroupGroupApiIdKeyValuePut({
        path: { group_api_id: body.groupApiId },
        body: { key_values: body.next },
        // Axios timeout defaults to 0; hung saves leave "Saving..." forever.
        timeout: REQUEST_TIMEOUT_MS,
        throwOnError: true,
      })
      if (body.removed.length === 0) {
        return
      }
      await bulkUpdateGroupKeyValuesPartiesGroupGroupApiIdKeyValueBulkUpdatePost(
        {
          path: { group_api_id: body.groupApiId },
          body: {
            updates: body.removed.map((key) => ({
              key,
              operation: "delete",
            })),
          },
          timeout: REQUEST_TIMEOUT_MS,
          throwOnError: true,
        },
      )
    },
    onSuccess: () => {
      lastSavedRef.current = cloneKeyValues(inFlightPayloadRef.current)
      if (!pendingFlushRef.current) {
        setSaveStatus("saved")
      }
    },
    onError: (err: AxiosError<{ detail?: unknown }>) => {
      // The pending payload is a newer edit, not a retry of the failed body.
      // Leave it queued so onSettled can flush it.
      if (pendingFlushRef.current) {
        return
      }
      setSaveStatus("error")
      latestPayloadRef.current = cloneKeyValues(lastSavedRef.current)
      setEditableData(cloneKeyValues(lastSavedRef.current))
      setEditorKey((key) => key + 1)
      showToast(
        "Something went wrong.",
        formatApiErrorDetail(err.response?.data?.detail),
        "error",
      )
    },
    onSettled: () => {
      queryClient.invalidateQueries({
        queryKey: readGroupKeyValuesPartiesGroupGroupApiIdKeyValueGetQueryKey({
          path: { group_api_id: groupApiId },
        }),
      })
      saveInFlightRef.current = false
      if (pendingFlushRef.current) {
        pendingFlushRef.current = false
        flushLatest()
      }
    },
  })

  const flushLatest = useCallback(() => {
    if (saveInFlightRef.current) {
      pendingFlushRef.current = true
      return
    }
    const previous = withoutAppSettings(lastSavedRef.current)
    const next = withoutAppSettings(latestPayloadRef.current)
    if (sameKeyValues(previous, next)) {
      pendingFlushRef.current = false
      return
    }
    saveInFlightRef.current = true
    const payload = cloneKeyValues(latestPayloadRef.current)
    inFlightPayloadRef.current = payload
    setSaveStatus("saving")
    addKey.mutate({
      groupApiId,
      next,
      removed: removedKeys(previous, next),
    })
  }, [addKey, groupApiId])

  // Coalesce keystrokes / rapid field edits into one save, same window as
  // draft response autosave. Unmount / pagehide flush covers Store tab switches.
  const { schedule: scheduleSave } = useDebouncedFlush(
    flushLatest,
    SAVE_DEBOUNCE_MS,
  )

  const handleEdit = ({ updated_src }: { updated_src: any }) => {
    setEditableData(updated_src)
    latestPayloadRef.current = updated_src
    setSaveStatus(
      sameKeyValues(updated_src, lastSavedRef.current) ? "saved" : "idle",
    )
    scheduleSave()
  }

  return (
    <div className="w-full">
      <h3 className="text-base font-semibold">Group Store</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Use this as a fast data store for the group.
      </p>
      <GroupStoreSaveStatus status={saveStatus} />
      <div className="mt-4 overflow-x-auto rounded-lg border">
        <Suspense
          fallback={
            <div className="p-4 text-sm text-muted-foreground">
              Loading editor...
            </div>
          }
        >
          <ReactJson
            key={editorKey}
            src={editableData}
            onEdit={handleEdit}
            onAdd={handleEdit}
            onDelete={handleEdit}
            theme="monokai"
            enableClipboard={false}
            displayDataTypes={false}
            collapsed={false}
            name={false}
            style={{ padding: "1rem" }}
          />
        </Suspense>
      </div>
    </div>
  )
}
