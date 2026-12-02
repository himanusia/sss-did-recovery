export interface Health {
  ok: boolean;
  chainId: number;
  registry: string;
  relayer: string;
  recoveryDelay: number;
  recoveryWindow: number;
  apps: Record<string, string>;
  challengeTtlSeconds: number;
  sessionTtlSeconds: number;
}

export interface DIDDocument {
  didHash: string;
  authKey: string;
  recoveryKey: string;
  shareRoot: string;
  threshold: number;
  shareCount: number;
  version: number;
  active: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface RecoveryRequest {
  requestId: string;
  newAuthKey: string;
  newRecoveryKey: string;
  newShareRoot: string;
  threshold: number;
  shareCount: number;
  requestedAt: number;
  executeAfter: number;
  expiresAt: number;
  executed: boolean;
  cancelled: boolean;
}

export interface AuditEvent {
  type:
    | 'registered'
    | 'recovery-initiated'
    | 'recovery-cancelled'
    | 'recovery-executed'
    | 'key-rotated'
    | 'deactivated';
  didHash: string;
  txHash: string;
  blockNumber: number;
  logIndex: number;
  timestamp: number | null;
  data: Record<string, string | number>;
}

export interface Challenge {
  challengeId: string;
  did: string;
  appId: string;
  appName: string;
  expiresAt: number;
  typedData: {
    domain: { name: string; version: string; chainId: number; verifyingContract: string };
    types: Record<string, { name: string; type: string }[]>;
    message: { did: string; app: string; nonce: string; issuedAt: number; expiresAt: number };
  };
}

export interface Session {
  token: string;
  did: string;
  appId: string;
  authKey: string;
  issuedAt: number;
  expiresAt: number;
}

export interface DidResponse {
  did: string;
  didHash: string;
  document: DIDDocument;
  recovery: RecoveryRequest | null;
  chainId: number;
  registry: string;
  recoveryDelay: number;
}

export interface GuardianInfo {
  id: string;
  label: string;
  publicKey: string;
}

export interface SealedEnvelope {
  guardianId: string;
  ciphertext: string;
}

export interface ShareStatus {
  did: string;
  count: number;
  guardians: string[];
  shareRoot: string | null;
}

export interface ShareBundle {
  guardianId: string;
  label: string;
  ciphertext: string;
}

export interface TicketOpened {
  ticketId: string;
  code: string;
  threshold: number;
  holders: string[];
}

export interface TicketStatus {
  ticketId: string;
  requestId: string;
  code: string;
  threshold: number;
  approvals: string[];
  ready: boolean;
  released: boolean;
  createdAt: string;
}

export interface GuardianTicket extends TicketStatus {
  didHash: string;
  holders: string[];
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(response.status, body?.error ?? response.statusText, body?.code ?? 'http_error');
  }
  return body as T;
}

export const api = {
  health: () => call<Health>('/api/health'),
  getDid: (did: string) => call<DidResponse>(`/api/did/${encodeURIComponent(did)}`),
  audit: (did: string) =>
    call<{ did: string; didHash: string; events: AuditEvent[] }>(`/api/audit/${encodeURIComponent(did)}`),

  guardians: () => call<{ guardians: GuardianInfo[] }>('/api/guardians'),
  shareStatus: (did: string) => call<ShareStatus>(`/api/shares/${encodeURIComponent(did)}`),
  depositShares: (body: { did: string; shareRoot: string; envelopes: SealedEnvelope[]; signature: string }) =>
    call<{ did: string; deposited: number }>('/api/shares/deposit', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  openTicket: (body: { did: string; requestId: string; transportPublicKey: string }) =>
    call<TicketOpened>('/api/recovery/tickets', { method: 'POST', body: JSON.stringify(body) }),
  ticketStatus: (ticketId: string) => call<TicketStatus>(`/api/recovery/tickets/${encodeURIComponent(ticketId)}`),
  releaseShares: (ticketId: string) =>
    call<{ ticketId: string; count: number; shares: ShareBundle[] }>(
      `/api/recovery/tickets/${encodeURIComponent(ticketId)}/shares`,
      { method: 'POST' },
    ),

  /** Each guardian signs in with its own token; it only sees tickets for DIDs it holds a share of. */
  guardianTickets: (token: string) =>
    call<{ guardian: { id: string; label: string }; tickets: GuardianTicket[] }>('/api/guardian/tickets', {
      headers: { 'X-Guardian-Token': token },
    }),
  guardianApprove: (token: string, ticketId: string) =>
    call<{ ticketId: string; guardianId: string; approvals: string[]; ready: boolean }>(
      `/api/guardian/tickets/${encodeURIComponent(ticketId)}/approve`,
      { method: 'POST', headers: { 'X-Guardian-Token': token } },
    ),

  prepareRotate: (did: string, newAuthKey: string) =>
    call<{ digest: string; version: number }>('/api/identity/rotate/prepare', {
      method: 'POST',
      body: JSON.stringify({ did, newAuthKey }),
    }),
  rotate: (did: string, newAuthKey: string, signature: string) =>
    call<{ txHash: string; document: DIDDocument }>('/api/identity/rotate', {
      method: 'POST',
      body: JSON.stringify({ did, newAuthKey, signature }),
    }),

  prepareRegister: (body: {
    did: string;
    didHash: string;
    authKey: string;
    recoveryKey: string;
    shareRoot: string;
    threshold: number;
    shareCount: number;
  }) => call<{ digest: string }>('/api/identity/prepare', { method: 'POST', body: JSON.stringify(body) }),
  register: (body: {
    did: string;
    didHash: string;
    authKey: string;
    recoveryKey: string;
    shareRoot: string;
    threshold: number;
    shareCount: number;
    signature: string;
  }) => call<{ did: string; didHash: string; txHash: string }>('/api/identity/register', {
    method: 'POST',
    body: JSON.stringify(body),
  }),

  challenge: (did: string, appId: string) =>
    call<Challenge>('/api/auth/challenge', { method: 'POST', body: JSON.stringify({ did, appId }) }),
  verify: (challengeId: string, signature: string) =>
    call<{ session: Session; authKey: string; version: number }>('/api/auth/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeId, signature }),
    }),
  session: (token: string) =>
    call<{ session: Session; document: DIDDocument }>('/api/auth/session', {
      headers: { Authorization: `Bearer ${token}` },
    }),
  logout: (token: string) =>
    call<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    }),

  initiateRecovery: (body: {
    did: string;
    newAuthKey: string;
    newRecoveryKey: string;
    newShareRoot: string;
    threshold: number;
    shareCount: number;
  }) =>
    call<{ txHash: string; requestId: string; executeAfter: number }>('/api/recovery/initiate', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  prepareRecovery: (did: string) =>
    call<{ request: RecoveryRequest; digest: string; readyAt: number; document: DIDDocument }>(
      '/api/recovery/prepare',
      {
      method: 'POST',
      body: JSON.stringify({ did }),
    }),
  executeRecovery: (did: string, requestId: string, signature: string) =>
    call<{ txHash: string; document: DIDDocument }>('/api/recovery/execute', {
      method: 'POST',
      body: JSON.stringify({ did, requestId, signature }),
    }),
  prepareCancel: (did: string) =>
    call<{ requestId: string; digest: string }>('/api/recovery/cancel/prepare', {
      method: 'POST',
      body: JSON.stringify({ did }),
    }),
  cancelRecovery: (did: string, requestId: string, signature: string) =>
    call<{ txHash: string }>('/api/recovery/cancel', {
      method: 'POST',
      body: JSON.stringify({ did, requestId, signature }),
    }),
};
