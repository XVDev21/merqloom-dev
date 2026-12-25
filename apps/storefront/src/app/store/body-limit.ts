// One cap for every storefront form post (MQ-401-1, G-W2-1). Web APIs only, so a unit test can load it.
// The largest legitimate post is buyer sign-in with every byte percent-encoded, about 4 KB.
export const FORM_BODY_LIMIT = 16 * 1024

/**
 * Parses a form body only when it fits the cap. Returns null when it is over: a declared Content-Length over the cap is
 * refused without reading, and a body with no usable length is read through a byte counter that stops at the cap.
 * A missing or malformed body rejects exactly as `request.formData()` did.
 */
export async function readCappedForm(request: Request, limit = FORM_BODY_LIMIT): Promise<FormData | null> {
  const declared = request.headers.get('content-length')
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > limit) return null
  const reader = request.body?.getReader()
  if (!reader) return request.formData()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength }
  const type = request.headers.get('content-type')
  return new Response(bytes, type ? { headers: { 'content-type': type } } : undefined).formData()
}
