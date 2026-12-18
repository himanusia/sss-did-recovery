import { getAddress, hexlify, TypedDataEncoder, verifyMessage, verifyTypedData } from 'ethers';
import type { TypedDataDomain, TypedDataField } from 'ethers';

export type AuthMethod = 'browser' | 'metamask';

export interface AuthSigner {
  address: string;
  signMessage(message: Uint8Array): Promise<string>;
  signTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>,
  ): Promise<string>;
}

interface InjectedProvider {
  isMetaMask?: boolean;
  providers?: InjectedProvider[];
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

let announcedMetaMask: InjectedProvider | undefined;
window.addEventListener('eip6963:announceProvider', (event) => {
  const detail = (event as CustomEvent<{ info: { rdns: string }; provider: InjectedProvider }>).detail;
  if (detail?.info?.rdns === 'io.metamask' && typeof detail.provider?.request === 'function') {
    announcedMetaMask = detail.provider;
  }
});

function getMetaMask(): InjectedProvider {
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  const injected = (window as Window & { ethereum?: InjectedProvider }).ethereum;
  const provider = announcedMetaMask ?? (injected?.providers ?? [injected]).find((item) => item?.isMetaMask);
  if (!provider) throw new Error('MetaMask tidak ditemukan. Pasang ekstensi MetaMask dan muat ulang halaman.');
  return provider;
}

export async function connectMetaMask(chainId: number, expectedAddress?: string): Promise<AuthSigner> {
  const provider = getMetaMask();

  async function request(method: string, params?: unknown[]): Promise<unknown> {
    try {
      return await provider.request({ method, params });
    } catch (cause) {
      const code = (cause as { code?: number } | null)?.code;
      if (code === 4001) throw new Error('Permintaan ditolak di MetaMask.');
      if (code === -32002) throw new Error('Selesaikan permintaan yang sedang terbuka di MetaMask.');
      throw cause;
    }
  }

  async function activeAccount(method: 'eth_requestAccounts' | 'eth_accounts') {
    const accounts = await request(method);
    if (!Array.isArray(accounts) || typeof accounts[0] !== 'string') {
      throw new Error('Pilih dan hubungkan akun di MetaMask.');
    }
    return getAddress(accounts[0]);
  }

  async function requireNetwork() {
    const network = await request('eth_chainId');
    if (typeof network !== 'string' || Number(network) !== chainId) {
      throw new Error(`Pilih jaringan Besu (chain ID ${chainId}) di MetaMask lalu coba lagi.`);
    }
  }

  const address = await activeAccount('eth_requestAccounts');
  if (expectedAddress && address !== getAddress(expectedAddress)) {
    throw new Error(`Pilih akun MetaMask ${expectedAddress} yang terdaftar pada DID ini.`);
  }
  await requireNetwork();

  async function sign(method: string, params: unknown[], recover: (signature: string) => string) {
    if ((await activeAccount('eth_accounts')) !== address) {
      throw new Error(`Akun MetaMask berubah. Pilih kembali akun ${address}.`);
    }
    await requireNetwork();
    const signature = await request(method, params);
    if (typeof signature !== 'string' || recover(signature) !== address) {
      throw new Error('Tanda tangan MetaMask tidak cocok dengan akun yang dipilih.');
    }
    return signature;
  }

  return {
    address,
    signMessage: (message) => sign('personal_sign', [hexlify(message), address], (signature) =>
      verifyMessage(message, signature),
    ),
    signTypedData: (domain, types, value) => {
      if (Number(domain.chainId) !== chainId) throw new Error('Jaringan pada challenge autentikasi tidak cocok.');
      const payload = TypedDataEncoder.getPayload(domain, types, value);
      return sign('eth_signTypedData_v4', [address, JSON.stringify(payload)], (signature) =>
        verifyTypedData(domain, types, value, signature),
      );
    },
  };
}
