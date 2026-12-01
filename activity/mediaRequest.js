/** Use playlist session parameters without sharing stale camera cookies. */
export function mediaRequest(context, init) {
  return new Request(context.url, { ...init, credentials: 'omit', cache: 'no-store' });
}
