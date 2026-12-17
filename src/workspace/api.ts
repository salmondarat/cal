// Client-side workspace API transport: talks to the backend workspace routes
// and adapts responses to the `WorkspaceTransport` interface used by the
// browser store (`src/workspace/store.ts`).
//
// All routes live behind the password gate; the caller is responsible for
// ensuring the session is authenticated before using this transport.
//
// Error mapping:
//   - 409 → WorkspaceConflictError (carries the server's `current` entity)
//   - 503 → Error with readOnly context (server is read-only)
//   - Other non-OK → Error with the server's error message

import type {
  EntityRecord,
  WorkspaceSnapshotResponse,
  WorkspaceTransport,
} from './store.ts';
import type { CollectionEntityType } from './collections.ts';

/** Base path for all workspace API routes. */
const API_BASE = '/api/workspace';

/** Shape of the `GET /api/workspace` response. */
interface WorkspaceApiResponse {
  schemaVersion: number;
  revision: number;
  savedAt: string;
  readOnly?: boolean;
  readOnlyReason?: string | null;
  settings: unknown;
  entities: Record<string, unknown[]>;
}

/** Shape of entity CRUD responses (`POST`/`PATCH`/`DELETE`). */
interface EntityApiResponse {
  entity: EntityRecord | null;
}

/** Thin fetch wrapper with timeout and consistent error handling. */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(10000), ...init });
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (err instanceof TypeError || name === 'AbortError' || name === 'TimeoutError') {
      throw new Error('The workspace service is unreachable.');
    }
    throw err;
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 409) {
      const error = new Error(body?.error ?? 'This entity changed since it was loaded.') as Error & {
        current?: EntityRecord | null;
      };
      error.name = 'WorkspaceConflictError';
      error.current = body?.current ?? null;
      throw error;
    }
    throw new Error(body?.error ?? `The workspace service responded with status ${res.status}.`);
  }
  return body as T;
}

/** Creates a `WorkspaceTransport` backed by the backend workspace API. */
export function createWorkspaceApiTransport(): WorkspaceTransport {
  return {
    async load(): Promise<WorkspaceSnapshotResponse> {
      const response = await request<WorkspaceApiResponse>(API_BASE);
      return response as unknown as WorkspaceSnapshotResponse;
    },

    async create(type: CollectionEntityType, body: Record<string, unknown>): Promise<EntityRecord> {
      const response = await request<EntityApiResponse>(`${API_BASE}/entities/${type}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return response.entity as EntityRecord;
    },

    async update(
      type: CollectionEntityType,
      id: string,
      body: Record<string, unknown> & { baseRevision: number },
    ): Promise<EntityRecord> {
      const { baseRevision, ...patch } = body;
      const response = await request<EntityApiResponse>(
        `${API_BASE}/entities/${type}/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...patch, baseRevision }),
        },
      );
      return response.entity as EntityRecord;
    },

    async remove(
      type: CollectionEntityType,
      id: string,
      options: { baseRevision: number; purge?: boolean },
    ): Promise<EntityRecord | null> {
      const params = new URLSearchParams({ baseRevision: String(options.baseRevision) });
      if (options.purge) params.set('purge', 'true');
      const response = await request<EntityApiResponse>(
        `${API_BASE}/entities/${type}/${encodeURIComponent(id)}?${params}`,
        { method: 'DELETE' },
      );
      return (response?.entity ?? null) as EntityRecord | null;
    },
  };
}
