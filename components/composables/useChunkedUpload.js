// Chunked file uploads.
//
// Large files are sent to the companion plugin in sequential chunks before the
// form is submitted, so no single request has to fit within PHP's
// post_max_size, a proxy's body limit, or a request timeout:
//
//   1. POST /forms/{formId}/uploads                     -> { upload_id, chunk_size }
//   2. POST /forms/{formId}/uploads/{upload_id}?offset=N (raw chunk bytes, repeated)
//   3. The submission sends input_{fieldId} = upload_id instead of the file.
//
// The server picks the chunk size, so it always fits that host's limits.
// Failed requests are retried with the same backoff the 970 video field used
// with tus. Plugin versions without these routes answer `rest_no_route`, which
// surfaces as ChunkedUploadsUnsupportedError so the caller can fall back to a
// single multipart request.

// Delay before each attempt (ms): one try plus three retries.
const RETRY_DELAYS = [0, 3000, 5000, 10000];

export class ChunkedUploadsUnsupportedError extends Error {
  constructor() {
    super('The WordPress plugin does not support chunked uploads.');
    this.name = 'ChunkedUploadsUnsupportedError';
  }
}

export class ChunkedUploadError extends Error {
  // fieldMessage: a message from the server meant to be shown next to the field.
  constructor(message, { fieldMessage = '', status = 0 } = {}) {
    super(message);
    this.name = 'ChunkedUploadError';
    this.fieldMessage = fieldMessage;
    this.status = status;
  }
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) {
    reject(signal.reason);
    return;
  }

  const timer = setTimeout(resolve, ms);

  signal?.addEventListener('abort', () => {
    clearTimeout(timer);
    reject(signal.reason);
  }, { once: true });
});

const isRetryableStatus = (status) => status >= 500 || status === 429;

export function useChunkedUpload({ endpoint, formId, apiKey }) {
  const baseUrl = `${endpoint}/wp-json/gf-headless/v1/forms/${formId}/uploads`;

  // File -> { fieldId, uploadId } for uploads that finished. A submission
  // rejected by validation keeps its uploads on the server, so resubmitting
  // reuses them instead of sending the bytes again.
  let completed = new WeakMap();

  const headers = (extra = {}) => (apiKey ? { 'X-API-Key': apiKey, ...extra } : { ...extra });

  const request = async (url, options, signal) => {
    const response = await fetch(url, { ...options, signal });
    let data = null;

    try {
      data = await response.json();
    } catch {
      // Non-JSON body (e.g. a proxy's HTML error page); status is enough.
    }

    return { response, data };
  };

  // Runs `attempt` until it gets a non-retryable response, retrying network
  // errors, 5xx and 429. Returns the last { response, data }.
  const withRetry = async (attempt, signal) => {
    let lastResult = null;
    let lastError = null;

    for (const delay of RETRY_DELAYS) {
      if (delay) {
        await wait(delay, signal);
      }

      try {
        lastResult = await attempt();
        lastError = null;

        if (!isRetryableStatus(lastResult.response.status)) {
          return lastResult;
        }
      } catch (error) {
        if (signal?.aborted) {
          throw error;
        }

        lastError = error;
      }
    }

    if (lastError) {
      throw new ChunkedUploadError('Upload failed. Please check your connection and try again.');
    }

    return lastResult;
  };

  const toError = ({ response, data }, fieldId) => new ChunkedUploadError(
    data?.message || `Upload failed (HTTP ${response.status}).`,
    {
      fieldMessage: data?.data?.validation_messages?.[fieldId] || '',
      status: response.status,
    }
  );

  const initUpload = async (file, fieldId, signal) => {
    const result = await withRetry(() => request(baseUrl, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        field_id: Number(fieldId),
        file_name: file.name,
        file_size: file.size,
      }),
    }, signal), signal);

    if (result.response.status === 404 && result.data?.code === 'rest_no_route') {
      throw new ChunkedUploadsUnsupportedError();
    }

    if (!result.response.ok || !result.data?.upload_id) {
      throw toError(result, fieldId);
    }

    return result.data;
  };

  // Sends one chunk; returns the server's total received byte count.
  const sendChunk = async (uploadId, offset, chunk, fieldId, signal) => {
    const result = await withRetry(() => request(`${baseUrl}/${uploadId}?offset=${offset}`, {
      method: 'POST',
      headers: headers({ 'Content-Type': 'application/octet-stream' }),
      body: chunk,
    }, signal), signal);

    // Offset mismatch: resume from what the server actually has.
    if (result.response.status === 409 && typeof result.data?.data?.received === 'number') {
      return result.data.data.received;
    }

    if (!result.response.ok || typeof result.data?.received !== 'number') {
      throw toError(result, fieldId);
    }

    return result.data.received;
  };

  /**
   * Upload one file in chunks.
   *
   * @param {File} file
   * @param {string|number} fieldId
   * @param {{ onProgress?: (bytesSent: number) => void, signal?: AbortSignal }} [options]
   * @returns {Promise<string>} The upload ID to submit in place of the file.
   */
  const uploadFile = async (file, fieldId, { onProgress, signal } = {}) => {
    const cached = completed.get(file);

    if (cached && cached.fieldId === String(fieldId)) {
      onProgress?.(file.size);
      return cached.uploadId;
    }

    const { upload_id: uploadId, chunk_size: chunkSize } = await initUpload(file, fieldId, signal);
    let offset = 0;

    onProgress?.(0);

    while (offset < file.size) {
      const end = Math.min(offset + chunkSize, file.size);
      const received = await sendChunk(uploadId, offset, file.slice(offset, end), fieldId, signal);

      if (received === offset) {
        throw new ChunkedUploadError('Upload failed. The server did not accept the file data.');
      }

      offset = received;
      onProgress?.(offset);
    }

    completed.set(file, { fieldId: String(fieldId), uploadId });

    return uploadId;
  };

  // Drop a finished upload so the file is sent again next time (e.g. the
  // server reported it expired).
  const forget = (file) => {
    completed.delete(file);
  };

  // The server consumes uploads on a successful submission.
  const forgetAll = () => {
    completed = new WeakMap();
  };

  return { uploadFile, forget, forgetAll };
}
