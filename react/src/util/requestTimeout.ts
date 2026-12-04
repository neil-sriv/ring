/** Axios defaults to no timeout. Small writes give up; uploads keep the longer proxy window. */
export const REQUEST_TIMEOUT_MS = 8_000

/** Multipart / image uploads need the longer nginx proxy window. */
export const UPLOAD_REQUEST_TIMEOUT_MS = 60_000
