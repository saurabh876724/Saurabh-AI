import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, streamSse } from './api';

type FetchMock = ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

/** Minimal stand-in for the reader contract streamSse consumes. */
function streamResponse(chunks: string[], status = 200): Response {
  const encoder = new TextEncoder();
  let index = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({}),
    body: {
      getReader: () => ({
        read: async () =>
          index < chunks.length
            ? { done: false, value: encoder.encode(chunks[index++]) }
            : { done: true, value: undefined },
        cancel: async () => undefined,
      }),
    },
  } as unknown as Response;
}

const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

let fetchMock: FetchMock;

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('request errors', () => {
  it('surfaces the backend message and code', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: 'Coarena is not configured.', code: 'not_configured' } }, 503),
    );
    const error = await api.status().catch((cause) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe('Coarena is not configured.');
    expect(error.code).toBe('not_configured');
    expect(error.status).toBe(503);
  });

  it('falls back to a generic message when the body is not JSON', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => {
        throw new Error('not json');
      },
    } as unknown as Response);
    const error = await api.status().catch((cause) => cause);
    expect(error.message).toBe('Request failed (500).');
    expect(error.code).toBe('error');
  });

  it('accepts FastAPI detail strings', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: 'Invalid or missing local access token.' }, 401));
    const error = await api.health().catch((cause) => cause);
    expect(error.message).toBe('Invalid or missing local access token.');
  });
});

describe('local session bootstrap', () => {
  it('opens one session for many parallel 401s and retries each request', async () => {
    let sessionCalls = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/session') {
        sessionCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return jsonResponse({ ok: true });
      }
      return sessionCalls ? jsonResponse({ status: 'ok' }) : jsonResponse({ error: { message: 'locked' } }, 401);
    });

    const results = await Promise.all([
      api.status(),
      api.models(),
      api.conversations(),
      api.projects(),
      api.userSettings(),
    ]);

    expect(results).toHaveLength(5);
    expect(sessionCalls).toBe(1);
    const sessionInit = fetchMock.mock.calls.find(([url]) => url === '/api/session')?.[1];
    expect(sessionInit).toMatchObject({ method: 'POST', credentials: 'same-origin' });
  });

  it('does not loop when the session cannot be opened', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/session' ? jsonResponse({ error: { message: 'forbidden' } }, 403) : jsonResponse({}, 401),
    );
    await expect(api.status()).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/session')).toHaveLength(1);
  });

  it('retries a stream once after opening a session', async () => {
    let attempt = 0;
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/session') return jsonResponse({ ok: true });
      attempt += 1;
      return attempt === 1 ? jsonResponse({}, 401) : streamResponse([frame('done', { content: 'ok' })]);
    });
    const events: string[] = [];
    await streamSse('/chat/stream', {}, ({ event }) => events.push(event), new AbortController().signal);
    expect(events).toEqual(['done']);
    expect(attempt).toBe(2);
  });
});

describe('credential handling', () => {
  it('only ever calls same-origin relative API paths', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await api.status();
    await api.models();
    await api.saveProviders({ coarena_api_key: 'secret' });
    await api.generateImages('a cat', '1024x1024', 1);
    for (const [url] of fetchMock.mock.calls) {
      expect(String(url).startsWith('/api/')).toBe(true);
      expect(String(url)).not.toMatch(/^https?:/);
    }
  });

  it('never attaches an Authorization header or bearer token', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await api.status();
    await api.saveProviders({ coarena_api_key: 'secret' });
    await api.generateImages('a cat', '1024x1024', 1);
    for (const [, init] of fetchMock.mock.calls) {
      const headers = ((init as RequestInit | undefined)?.headers ?? {}) as Record<string, string>;
      for (const name of Object.keys(headers)) {
        expect(name.toLowerCase()).not.toBe('authorization');
        expect(name.toLowerCase()).not.toBe('x-app-token');
      }
      expect(JSON.stringify(init ?? {})).not.toContain('Bearer ');
    }
  });

  it('sends cookies so the HttpOnly session cookie authenticates the request', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));
    await api.status();
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin' });
  });
});

describe('streamSse parsing', () => {
  const collect = async (chunks: string[]) => {
    fetchMock.mockResolvedValue(streamResponse(chunks));
    const events: { event: string; data: Record<string, any> }[] = [];
    await streamSse('/chat/stream', { content: 'hi' }, (event) => events.push(event), new AbortController().signal);
    return events;
  };

  it('emits every complete frame in order', async () => {
    const events = await collect([
      frame('meta', { message_id: 'm1' }),
      frame('delta', { text: 'Hel' }),
      frame('delta', { text: 'lo' }),
      frame('done', { content: 'Hello' }),
    ]);
    expect(events.map((event) => event.event)).toEqual(['meta', 'delta', 'delta', 'done']);
    expect(events[1].data.text).toBe('Hel');
    expect(events[3].data.content).toBe('Hello');
  });

  it('reassembles a frame split across network chunks', async () => {
    const whole = frame('delta', { text: 'split across chunks' });
    const events = await collect([whole.slice(0, 12), whole.slice(12, 30), whole.slice(30)]);
    expect(events).toHaveLength(1);
    expect(events[0].data.text).toBe('split across chunks');
  });

  it('flushes a trailing frame that has no blank-line terminator', async () => {
    const events = await collect([frame('done', { content: 'tail' }).trimEnd()]);
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('done');
  });

  it('joins multi-line data payloads', async () => {
    const events = await collect(['event: delta\ndata: {"text":\ndata: "joined"}\n\n']);
    expect(events[0].data.text).toBe('joined');
  });

  it('ignores malformed frames instead of killing the stream', async () => {
    const events = await collect([
      'event: delta\ndata: {not json}\n\n',
      ': keep-alive comment\n\n',
      frame('done', { content: 'survived' }),
    ]);
    expect(events.map((event) => event.event)).toEqual(['done']);
    expect(events[0].data.content).toBe('survived');
  });

  it('posts JSON and asks for an event stream', async () => {
    fetchMock.mockResolvedValue(streamResponse([frame('done', {})]));
    await streamSse('/chat/stream', { content: 'hi' }, () => undefined, new AbortController().signal);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/chat/stream');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Accept).toBe('text/event-stream');
    expect(JSON.parse(String(init.body))).toEqual({ content: 'hi' });
  });

  it('raises a typed error when the server returns no body', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, body: null } as unknown as Response);
    const error = await streamSse('/chat/stream', {}, () => undefined, new AbortController().signal).catch((c) => c);
    expect(error).toBeInstanceOf(ApiError);
    expect(error.code).toBe('no_stream');
  });

  it('propagates an abort so the caller can stop cleanly', async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      init.signal?.addEventListener('abort', () => undefined);
      controller.abort();
      throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    });
    const error = await streamSse('/chat/stream', {}, () => undefined, controller.signal).catch((c) => c);
    expect(error.name).toBe('AbortError');
  });
});

describe('query building', () => {
  it('encodes conversation search and project filters', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ conversations: [] }));
    await api.conversations('hello world', 'p1');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/conversations?search=hello+world&project_id=p1');
  });

  it('omits the query string when there is nothing to filter', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ conversations: [] }));
    await api.conversations();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/conversations');
  });

  it('encodes model ids that contain slashes or spaces', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ model_id: 'x', status: {}, rpm_limit: 30 }));
    await api.verifyModel('vendor/model name', true, false);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/models/vendor%2Fmodel%20name/verify?vision=true&tools=false');
  });
});