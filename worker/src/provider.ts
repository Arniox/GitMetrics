// Workers compatibility dates before 2026-12-22 do not support redirect:"error".
// Use manual mode and fail closed instead; credentials must never follow redirects.
export class ProviderRequestError extends Error {}

export async function providerFetch(
  url: string,
  init: RequestInit = {},
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
      throw new ProviderRequestError('Provider request timed out; restart setup and try again');
    }
    // Never expose raw errors that could contain authorization codes or webhook tokens.
    throw new ProviderRequestError('Provider connection failed; restart setup and try again');
  }
  if (response.status >= 300 && response.status < 400) {
    throw new ProviderRequestError('Provider returned an unexpected redirect; restart setup');
  }
  return response;
}
