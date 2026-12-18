/** A stand-in for api.github.com: answers by method and path, GraphQL by a function of the query. */
export type FakeAnswer = {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
};

export function fakeGithub(
  rest: Record<string, FakeAnswer>,
  graphql: (
    query: string,
    variables: Record<string, unknown>,
  ) => FakeAnswer = () => ({
    status: 500,
  }),
  /** Asked before `rest`: answers for paths a map cannot name, or that change as the test writes; undefined passes. */
  route?: (
    method: string,
    path: string,
    body: unknown,
  ) => FakeAnswer | undefined,
) {
  const calls: { method: string; path: string; auth: string | null }[] = [];
  /** What `x-oauth-scopes` says on every answer; null leaves the header out (a fine-grained or app token). */
  const token = {
    scopes: 'repo, project, workflow, read:org' as string | null,
  };
  const answer = (a: FakeAnswer) =>
    new Response(a.body === undefined ? null : JSON.stringify(a.body), {
      status: a.status ?? 200,
      headers: {
        ...(token.scopes !== null && { 'x-oauth-scopes': token.scopes }),
        ...a.headers,
      },
    });
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.host !== 'api.github.com')
      throw new Error(`Unexpected host ${url.host}`);
    const method = init?.method ?? 'GET';
    const auth =
      (init?.headers as Record<string, string> | undefined)?.Authorization ??
      null;
    calls.push({ method, path: url.pathname + url.search, auth });
    if (url.pathname === '/graphql') {
      const b = JSON.parse(String(init?.body)) as {
        query: string;
        variables?: Record<string, unknown>;
      };
      return answer(graphql(b.query, b.variables ?? {}));
    }
    const routed = route?.(
      method,
      url.pathname + url.search,
      init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    );
    if (routed) return answer(routed);
    const hit =
      rest[`${method} ${url.pathname}${url.search}`] ??
      rest[`${method} ${url.pathname}`];
    return answer(hit ?? { status: 404, body: { message: 'Not Found' } });
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, calls, token };
}
