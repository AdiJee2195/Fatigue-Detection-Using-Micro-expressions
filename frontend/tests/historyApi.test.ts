import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  deleteHistorySession,
  fetchHistorySessions,
} from '../src/lib/gatewayApi';

afterEach(() => vi.unstubAllGlobals());

describe('authenticated session history', () => {
  it('loads history from the configured service with the current token', async () => {
    const rows = [{ session_id: 'operator-1' }];
    const request = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => rows });
    vi.stubGlobal('fetch', request);
    expect(
      await fetchHistorySessions('https://history.example/', 'current-token'),
    ).toEqual(rows);
    expect(request).toHaveBeenCalledWith(
      'https://history.example/v1/history/sessions',
      {
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer current-token',
        },
      },
    );
  });
  it('deletes only the encoded session path and forwards authentication', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', request);
    await deleteHistorySession(
      'operator/1',
      'https://history.example/',
      'current-token',
    );
    expect(request).toHaveBeenCalledWith(
      'https://history.example/v1/history/sessions/operator%2F1',
      {
        method: 'DELETE',
        headers: { Authorization: 'Bearer current-token' },
      },
    );
  });
  it('does not invent an Authorization header when no token is configured', async () => {
    const request = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => [] });
    vi.stubGlobal('fetch', request);
    await fetchHistorySessions('https://history.example');
    expect(request.mock.calls[0]?.[1].headers).toEqual({
      Accept: 'application/json',
    });
  });
  it('surfaces failed history and delete requests instead of showing success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 401 }),
    );
    await expect(
      fetchHistorySessions('https://history.example', 'expired'),
    ).rejects.toThrow('401');
    await expect(
      deleteHistorySession('operator-1', 'https://history.example', 'expired'),
    ).rejects.toThrow('401');
  });
});
