import { Wallet, getBytes, keccak256, toUtf8Bytes } from 'ethers';
import {
  buildShareProof,
  combineShares,
  createAuthKeyPair,
  didHash,
  fromHex,
  newDid,
  randomScalar,
  recoveryAddress,
  secureShuffle,
  shareRoot,
  splitSecret,
  toEnvelope,
  verifyShare,
} from '@sss/crypto';
import { api, type DIDDocument, type GuardianInfo, type Health, type SealedEnvelope } from './api';
import { openSealed, sealTo, ticketCode, transportKeyPair, hexOf } from './sealing';
import { connectMetaMask, type AuthMethod, type AuthSigner } from './wallet';

type SignedDeposit = Parameters<typeof api.depositShares>[0];

export interface IdentityRecord {
  did: string;
  didHash: string;
  /** MetaMask identities never store their authentication private key here. */
  authPrivateKey: string | null;
  authMethod?: AuthMethod;
  authLost?: boolean;
  authAddress: string;
  recoveryAddress: string;
  shareRoot: string;
  threshold: number;
  shareCount: number;
  version: number;
  createdAt: number;
  registerTx: string;
  pendingDeposit?: SignedDeposit;
}

export interface PendingRecovery {
  requestId: string;
  executeAfter: number;
  initiatedAt: number;
  initiateTx: string;
  newAuthPrivateKey: string | null;
  newAuthMethod?: AuthMethod;
  newAuthAddress: string;
  newRecoveryAddress: string;
  newShareRoot: string;
  newThreshold: number;
  newShareCount: number;
  /** Sealed envelopes for the next share set, deposited right after rotation. */
  newEnvelopes: SealedEnvelope[];
  /** Share ticket: transport key bound to this request, approved by guardians. */
  ticketId?: string;
  ticketCode?: string;
  transportPrivateKey?: string;
}

/**
 * A recovery request this device did not open (an attacker's, or one from a
 * lost device). The owner can clear it with the recovery key: guardians release
 * the shares to a ticket on *that* request, the device rebuilds the recovery
 * key and signs the cancellation.
 */
export interface ForeignClaim {
  requestId: string;
  ticketId: string;
  ticketCode: string;
  transportPrivateKey: string;
}

export interface Store {
  identity: IdentityRecord | null;
  pending: PendingRecovery | null;
  foreign?: ForeignClaim | null;
}

const STORAGE_KEY = 'sss-did-demo-v2';
const LEGACY_KEY = 'sss-did-demo-v1';

export function loadStore(): Store {
  try {
    localStorage.removeItem(LEGACY_KEY);
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { identity: null, pending: null, foreign: null };
    const parsed = JSON.parse(raw) as Store;
    return { identity: parsed.identity ?? null, pending: parsed.pending ?? null, foreign: parsed.foreign ?? null };
  } catch {
    return { identity: null, pending: null, foreign: null };
  }
}

export function saveStore(store: Store): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

export function clearStore(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export function hasAuthKey(identity: IdentityRecord): boolean {
  return !identity.authLost && (identity.authMethod === 'metamask' || Boolean(identity.authPrivateKey));
}

export async function authSigner(identity: IdentityRecord, chainId?: number): Promise<AuthSigner> {
  if (!identity.authLost && identity.authMethod === 'metamask') {
    return connectMetaMask(chainId ?? (await api.health()).chainId, identity.authAddress);
  }
  if (!identity.authLost && identity.authPrivateKey) return new Wallet(identity.authPrivateKey);
  throw new Error('Kunci autentikasi tidak tersedia di perangkat ini.');
}

export interface Material {
  recoveryAddress: string;
  shareRoot: string;
  envelopes: SealedEnvelope[];
}

/**
 * Splits the recovery secret and seals one envelope per guardian.
 *
 * The assignment is shuffled in the browser and the guardian list only contains
 * public keys, so the network stores opaque boxes: it cannot tell which share
 * index any guardian received. Plaintext shares exist only inside this function.
 */
export function createMaterial(threshold: number, shareCount: number, guardians: GuardianInfo[]): Material {
  if (guardians.length < shareCount) {
    throw new Error(`butuh ${shareCount} guardian aktif, jaringan hanya punya ${guardians.length}`);
  }
  const secret = randomScalar();
  const shares = splitSecret(secret, threshold, shareCount);
  const root = shareRoot(shares);

  const order = secureShuffle(Array.from({ length: guardians.length }, (_, index) => index));

  const envelopes = shares.map((share, position) => {
    const guardian = guardians[order[position] % guardians.length];
    const proof = buildShareProof(shares, share.index);
    const payload = toEnvelope(share, proof, root, guardian.id);
    const sealed = sealTo(new TextEncoder().encode(JSON.stringify(payload)), guardian.publicKey);
    return { guardianId: guardian.id, ciphertext: sealed };
  });

  return { recoveryAddress: recoveryAddress(secret), shareRoot: root, envelopes };
}

/**
 * The message an auth key signs to (re)place its envelopes. Byte-identical to
 * services/api/app/deposit.py: without it the API refuses the deposit, so nobody
 * else can overwrite this identity's mailboxes.
 */
export function depositMessage(
  chainId: number,
  registry: string,
  didHashValue: string,
  root: string,
  envelopes: SealedEnvelope[],
): string {
  const lines = envelopes.map((item) => `${item.guardianId}:${item.ciphertext.toLowerCase()}`).join('\n');
  return [
    'sss-did deposit v1',
    `chain: ${chainId}`,
    `registry: ${registry.toLowerCase()}`,
    `did: ${didHashValue.toLowerCase()}`,
    `root: ${root.toLowerCase()}`,
    `envelopes: ${keccak256(toUtf8Bytes(lines))}`,
  ].join('\n');
}

async function prepareDeposit(signer: AuthSigner, network: Health, did: string, root: string, envelopes: SealedEnvelope[]) {
  const message = depositMessage(network.chainId, network.registry, didHash(did), root, envelopes);
  const signature = await signer.signMessage(toUtf8Bytes(message));
  return { did, shareRoot: root, envelopes, signature };
}

export async function submitPendingDeposit(identity: IdentityRecord): Promise<IdentityRecord> {
  if (!identity.pendingDeposit) return identity;
  await api.depositShares(identity.pendingDeposit);
  return { ...identity, pendingDeposit: undefined };
}

async function tryDeposit(identity: IdentityRecord): Promise<IdentityRecord> {
  try {
    return await submitPendingDeposit(identity);
  } catch {
    // The chain transaction already succeeded. Keep the signed envelopes for retry.
    return identity;
  }
}

export type CreateStep = 'auth-key' | 'shares' | 'commitment' | 'signature' | 'relay' | 'distribute';

export async function createIdentity(
  threshold: number,
  shareCount: number,
  onStep: (step: CreateStep) => void,
  authMethod: AuthMethod = 'browser',
): Promise<IdentityRecord> {
  onStep('auth-key');
  const network = await api.health();
  const privateKey = authMethod === 'browser' ? createAuthKeyPair().privateKey : null;
  const signer = privateKey ? new Wallet(privateKey) : await connectMetaMask(network.chainId);
  const did = newDid();
  const hash = didHash(did);

  onStep('shares');
  const guardians = (await api.guardians()).guardians;
  const material = createMaterial(threshold, shareCount, guardians);

  onStep('commitment');
  const payload = {
    did,
    didHash: hash,
    authKey: signer.address,
    recoveryKey: material.recoveryAddress,
    shareRoot: material.shareRoot,
    threshold,
    shareCount,
  };
  const { digest } = await api.prepareRegister(payload);

  onStep('signature');
  const signature = await signer.signMessage(getBytes(digest));
  const deposit = await prepareDeposit(signer, network, did, material.shareRoot, material.envelopes);

  onStep('relay');
  const registered = await api.register({ ...payload, signature });

  onStep('distribute');
  return tryDeposit({
    did,
    didHash: hash,
    authPrivateKey: privateKey,
    authAddress: signer.address,
    authMethod,
    recoveryAddress: material.recoveryAddress,
    shareRoot: material.shareRoot,
    threshold,
    shareCount,
    version: 1,
    createdAt: Date.now(),
    registerTx: registered.txHash,
    pendingDeposit: deposit,
  });
}

export type RecoveryStep = 'request' | 'verify' | 'reconstruct' | 'signature' | 'relay' | 'distribute';

export async function beginRecovery(
  identity: IdentityRecord,
  threshold: number,
  shareCount: number,
  authMethod: AuthMethod = 'browser',
): Promise<PendingRecovery> {
  const privateKey = authMethod === 'browser' ? createAuthKeyPair().privateKey : null;
  const signer = privateKey ? new Wallet(privateKey) : await connectMetaMask((await api.health()).chainId);
  if (signer.address.toLowerCase() === identity.authAddress.toLowerCase()) {
    throw new Error('Pilih akun MetaMask yang berbeda untuk mengganti kunci autentikasi lama.');
  }
  const guardians = (await api.guardians()).guardians;
  const material = createMaterial(threshold, shareCount, guardians);
  const result = await api.initiateRecovery({
    did: identity.did,
    newAuthKey: signer.address,
    newRecoveryKey: material.recoveryAddress,
    newShareRoot: material.shareRoot,
    threshold,
    shareCount,
  });

  return {
    requestId: result.requestId,
    executeAfter: result.executeAfter,
    initiatedAt: Date.now(),
    initiateTx: result.txHash,
    newAuthPrivateKey: privateKey,
    newAuthAddress: signer.address,
    newAuthMethod: authMethod,
    newRecoveryAddress: material.recoveryAddress,
    newShareRoot: material.shareRoot,
    newThreshold: threshold,
    newShareCount: shareCount,
    newEnvelopes: material.envelopes,
  };
}

/**
 * Binds a fresh transport key to the open request. The code is computed here,
 * from our own key, and must match the server's: it is what the owner reads
 * to each guardian before they approve.
 */
export async function ensureTicket(identity: IdentityRecord, pending: PendingRecovery): Promise<PendingRecovery> {
  if (pending.ticketId && pending.transportPrivateKey) return pending;
  return { ...pending, ...(await openTicketFor(identity, pending.requestId)) };
}

async function openTicketFor(identity: IdentityRecord, requestId: string) {
  const transport = transportKeyPair();
  const opened = await api.openTicket({
    did: identity.did,
    requestId,
    transportPublicKey: hexOf(transport.publicKey),
  });
  const local = ticketCode(identity.didHash, requestId, transport.publicKey);
  if (opened.code !== local) throw new Error('kode tiket dari server tidak cocok dengan kunci transport perangkat ini');
  return { ticketId: opened.ticketId, ticketCode: local, transportPrivateKey: hexOf(transport.privateKey) };
}

/**
 * Takes the k shares released to a ticket, opens them with the ticket's
 * transport key, checks each against the on-chain root and rebuilds the
 * recovery secret, refusing anything that does not match the on-chain key.
 */
async function gatherSecret(ticketId: string, transportPrivateKey: string, document: DIDDocument): Promise<bigint> {
  const bundle = await api.releaseShares(ticketId);
  if (bundle.shares.length < document.threshold) {
    throw new Error(`jaringan hanya mengembalikan ${bundle.shares.length} share dari ${document.threshold} yang dibutuhkan`);
  }
  const transportPrivate = fromHex(transportPrivateKey);
  const shares = bundle.shares.map((share) => {
    let envelope: { version: number; index: number; value: string; proof: Parameters<typeof verifyShare>[1] };
    try {
      envelope = JSON.parse(new TextDecoder().decode(openSealed(share.ciphertext, transportPrivate)));
    } catch {
      throw new Error(`share dari ${share.label} tidak bisa dibuka dengan kunci transport ini`);
    }
    const piece = { index: envelope.index, value: BigInt(envelope.value) };
    if (!verifyShare(piece, envelope.proof, document.shareRoot)) {
      throw new Error(`share dari ${share.label} tidak cocok dengan commitment on-chain`);
    }
    return piece;
  });
  const secret = combineShares(shares);
  if (recoveryAddress(secret).toLowerCase() !== document.recoveryKey.toLowerCase()) {
    throw new Error('rekonstruksi gagal: secret tidak cocok dengan recovery key on-chain');
  }
  return secret;
}

function recoveryWallet(secret: bigint): Wallet {
  return new Wallet(`0x${secret.toString(16).padStart(64, '0')}`);
}

/** Opens a ticket on a request this device did not create, so guardians can release shares to it. */
export async function claimForeignRequest(identity: IdentityRecord, requestId: string): Promise<ForeignClaim> {
  return { requestId, ...(await openTicketFor(identity, requestId)) };
}

/** Rebuilds the recovery key from the released shares and cancels the foreign request with it. */
export async function cancelForeignWithRecoveryKey(identity: IdentityRecord, claim: ForeignClaim): Promise<string> {
  const prepared = await api.prepareCancel(identity.did);
  if (prepared.requestId !== claim.requestId) throw new Error('permintaan asing sudah berganti, muat ulang halaman');
  const { document } = await api.getDid(identity.did);
  const secret = await gatherSecret(claim.ticketId, claim.transportPrivateKey, document);
  const signature = await recoveryWallet(secret).signMessage(getBytes(prepared.digest));
  return (await api.cancelRecovery(identity.did, claim.requestId, signature)).txHash;
}

/** Cancels the open request (own or foreign) with the auth key still on this device. */
export async function cancelWithAuthKey(identity: IdentityRecord, requestId: string): Promise<string> {
  const signer = await authSigner(identity);
  const prepared = await api.prepareCancel(identity.did);
  if (prepared.requestId !== requestId) throw new Error('permintaan sudah berganti, muat ulang halaman');
  const signature = await signer.signMessage(getBytes(prepared.digest));
  return (await api.cancelRecovery(identity.did, requestId, signature)).txHash;
}


export interface RecoveryOutcome {
  document: DIDDocument;
  txHash: string;
  identity: IdentityRecord;
}

/**
 * Collects the k shares released to this device's ticket (after k guardians
 * approved it), opens them with the ticket's transport key, verifies each share
 * against the on-chain root, reconstructs the secret locally and signs the
 * rotation. No share or secret leaves this function.
 */
export async function completeRecovery(
  identity: IdentityRecord,
  pending: PendingRecovery,
  onStep: (step: RecoveryStep) => void,
): Promise<RecoveryOutcome> {
  onStep('request');
  const prepared = await api.prepareRecovery(identity.did);
  if (prepared.request.requestId !== pending.requestId) {
    throw new Error('request pemulihan berubah, muat ulang halaman');
  }
  if (!pending.ticketId || !pending.transportPrivateKey) throw new Error('tiket share belum dibuat');

  onStep('verify');
  const secret = await gatherSecret(pending.ticketId, pending.transportPrivateKey, prepared.document);
  onStep('reconstruct');

  onStep('signature');
  const signature = await recoveryWallet(secret).signMessage(getBytes(prepared.digest));
  const network = await api.health();
  const signer = await authSigner({
    ...identity,
    authPrivateKey: pending.newAuthPrivateKey,
    authAddress: pending.newAuthAddress,
    authMethod: pending.newAuthMethod,
    authLost: false,
  }, network.chainId);
  const deposit = await prepareDeposit(signer, network, identity.did, pending.newShareRoot, pending.newEnvelopes);

  onStep('relay');
  const executed = await api.executeRecovery(identity.did, pending.requestId, signature);

  onStep('distribute');
  return {
    document: executed.document,
    txHash: executed.txHash,
    identity: await tryDeposit({
      ...identity,
      authPrivateKey: pending.newAuthPrivateKey,
      authAddress: pending.newAuthAddress,
      authMethod: pending.newAuthMethod ?? 'browser',
      authLost: false,
      recoveryAddress: pending.newRecoveryAddress,
      shareRoot: pending.newShareRoot,
      threshold: pending.newThreshold,
      shareCount: pending.newShareCount,
      version: executed.document.version,
      pendingDeposit: deposit,
    }),
  };
}

export async function cancelRecovery(identity: IdentityRecord, pending: PendingRecovery): Promise<string> {
  return cancelWithAuthKey(identity, pending.requestId);
}

/**
 * Voluntary auth-key rotation (new device, routine hygiene), signed by the
 * current auth key. Recovery key and share set stay as they are, and every
 * session opened with the old key is revoked by the API.
 */
export async function rotateAuthKey(identity: IdentityRecord, metaMaskTarget?: string): Promise<IdentityRecord> {
  const signer = await authSigner(identity);
  if (identity.authMethod === 'metamask' && !metaMaskTarget) {
    throw new Error('Pilih akun MetaMask tujuan sebelum merotasi kunci.');
  }
  const next = metaMaskTarget ? { address: metaMaskTarget, privateKey: null } : createAuthKeyPair();
  const prepared = await api.prepareRotate(identity.did, next.address);
  const signature = await signer.signMessage(getBytes(prepared.digest));
  const result = await api.rotate(identity.did, next.address, signature);
  return {
    ...identity,
    authPrivateKey: next.privateKey,
    authAddress: next.address,
    authMethod: metaMaskTarget ? 'metamask' : 'browser',
    version: result.document.version,
  };
}
