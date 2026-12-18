/**
 * Browser run of the whole story against a running stack (scripts/stack.sh boot):
 *
 *   identity → login at both apps → voluntary rotation → device lost →
 *   an attacker opens a recovery request → the owner gets the guardians to
 *   release the shares to a ticket on *that* request and cancels it with the
 *   recovery key → the owner opens their own request → guardians approve with
 *   their own tokens → recovery → audit trail.
 *
 * Every step is asserted; a failure exits non-zero. With SHOTS=<dir> it also
 * writes the documentation screenshots (1440×1000 @2x).
 *
 *   scripts/stack.sh ui            # run
 *   scripts/stack.sh screenshots   # run and refresh docs/screenshots
 */
import { chromium } from 'playwright';
import { Wallet, getBytes } from 'ethers';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..', '..', '..');
const CONSOLE = process.env.CONSOLE_URL ?? 'http://127.0.0.1:8080';
const API = process.env.API_URL ?? 'http://127.0.0.1:8788';
const tokens = JSON.parse(readFileSync(process.env.GUARDIAN_TOKENS_FILE ?? join(ROOT, '.guardian-tokens'), 'utf8'));
const SHOTS = process.env.SHOTS ? resolve(process.env.SHOTS) : null;
const useMetaMask = process.env.SSS_UI_SIGNER === 'metamask';
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

const codeRe = /^[0-9A-Z]{4}-[0-9A-Z]{4}$/;
const log = (message) => console.log(`${new Date().toISOString().slice(11, 19)}  ${message}`);
function expect(condition, message) {
  if (!condition) throw new Error(`assertion failed: ${message}`);
  log(`✓ ${message}`);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 2 });
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(String(error)));

const wallets = useMetaMask ? Array.from({ length: 3 }, () => Wallet.createRandom()) : [];
let walletIndex = 0;
let walletChain = '0x539';
let rejectPersonalSign = false;
if (useMetaMask) {
  await page.exposeFunction('demoWalletRequest', async ({ method, params }) => {
    const wallet = wallets[walletIndex];
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return { value: [wallet.address] };
    if (method === 'eth_chainId') return { value: walletChain };
    if (method === 'personal_sign' && params[1] === wallet.address) {
      if (rejectPersonalSign) return { code: 4001 };
      return { value: await wallet.signMessage(getBytes(params[0])) };
    }
    if (method === 'eth_signTypedData_v4' && params[0] === wallet.address) {
      const { domain, types, message } = JSON.parse(params[1]);
      delete types.EIP712Domain;
      return { value: await wallet.signTypedData(domain, types, message) };
    }
    throw new Error(`unexpected wallet RPC: ${method}`);
  });
  await page.addInitScript(() => {
    window.addEventListener('eip6963:requestProvider', () => {
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
        detail: {
          info: { rdns: 'io.metamask' },
          provider: {
            async request(call) {
              const result = await window.demoWalletRequest(call);
              if (result.code) throw Object.assign(new Error('Rejected'), { code: result.code });
              return result.value;
            },
          },
        },
      }));
    });
  });
}

async function expectWalletIdentity(index) {
  if (!useMetaMask) return;
  await page.waitForFunction((address) => {
    const identity = JSON.parse(localStorage.getItem('sss-did-demo-v2'))?.identity;
    return identity?.authPrivateKey === null && identity.authMethod === 'metamask' && identity.authAddress === address;
  }, wallets[index].address);
  expect(true, 'the DID uses the selected wallet address and stores no auth private key');
}

// nginx allows 6 relayed transactions per minute per IP (burst 3).
const pace = () => page.waitForTimeout(11000);
const tab = (name) => page.getByRole('button', { name: new RegExp(name) }).first().click();
async function shot(name) {
  if (!SHOTS) return;
  await page.waitForTimeout(400); // let counters settle
  await page.evaluate(() => window.scrollTo(0, 0));
  // transient toasts would cover the corner of every documentation shot
  await page.screenshot({ path: join(SHOTS, name), style: '.toast { display: none !important; }' });
  log(`screenshot ${name}`);
}
async function enabled(label, timeout) {
  await page.waitForFunction(
    (text) => {
      const button = [...document.querySelectorAll('button')].find((item) => item.textContent.includes(text));
      return button && !button.disabled;
    },
    label,
    { timeout },
  );
}

async function guardiansApprove(code, ids) {
  await tab('Guardian');
  for (const id of ids) {
    const chip = page.getByRole('button', { name: new RegExp(`Guardian ${id.slice(1)} ✕`) });
    if (await chip.count()) continue;
    await page.getByPlaceholder('g1.…').fill(tokens[id]);
    await page.getByRole('button', { name: 'Masuk', exact: true }).click();
    await chip.waitFor({ timeout: 15000 });
  }
  const codeInput = page.getByPlaceholder('XXXX-XXXX');
  await codeInput.fill('ZZZZ-ZZZZ');
  expect(
    (await page.getByText('Tidak ada tiket dengan kode itu').isVisible()) &&
      (await page.getByRole('button', { name: /Setujui sebagai/ }).count()) === 0,
    'a wrong code shows no ticket and no approve button',
  );
  await codeInput.fill(code);
  await page.getByText(`Tiket ${code}`).waitFor({ timeout: 20000 });
  for (const id of ids) {
    await page.getByRole('button', { name: `Setujui sebagai Guardian ${id.slice(1)}` }).click();
    await page.getByRole('button', { name: `Guardian ${id.slice(1)} ✓` }).waitFor({ timeout: 20000 });
  }
  expect(true, `guardians ${ids.join(', ')} approved ticket ${code} with their own tokens`);
}

try {
  await page.goto(CONSOLE);
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload();
  await shot('00-start.png');

  const createButton = page.getByRole('button', { name: /Buat identitas 3-of-5/ });
  if (useMetaMask) {
    await page.getByRole('combobox', { name: /Penanda tangan autentikasi/ }).selectOption('metamask');
    walletChain = '0x1';
    await createButton.click();
    await page.getByText('Pilih jaringan Besu', { exact: false }).waitFor();
    walletChain = '0x539';
    rejectPersonalSign = true;
    await createButton.click();
    await page.getByText('Permintaan ditolak di MetaMask.', { exact: true }).waitFor();
    rejectPersonalSign = false;
  }
  await createButton.click();
  await page.getByText('aktif · v1').waitFor({ timeout: 60000 });
  await expectWalletIdentity(0);
  const did = (await page.locator('.did-chip').getAttribute('title')).trim();
  expect(did.startsWith('did:sss:0x'), `identity registered: ${did}`);
  await shot('01-identity.png');

  await tab('Aplikasi');
  if (useMetaMask) {
    walletIndex = 1;
    await page.getByRole('button', { name: 'Masuk ke Portal Klinik' }).click();
    await page.getByText('yang terdaftar pada DID ini.', { exact: false }).waitFor();
    walletIndex = 0;
  }
  for (const app of ['Portal Klinik', 'Pasar Digital']) {
    await page.getByRole('button', { name: `Masuk ke ${app}` }).click();
  }
  await page.getByRole('button', { name: 'Cek sesi aktif' }).nth(1).waitFor({ timeout: 30000 });
  expect(true, 'the same DID logged in to both apps');
  await shot('02-auth.png');

  await tab('Identitas');
  await pace();
  if (useMetaMask) {
    walletIndex = 1;
    await page.getByRole('button', { name: 'Pilih akun MetaMask baru' }).click();
    await page.getByText('Tujuan rotasi', { exact: false }).waitFor();
    walletIndex = 0;
  }
  await page.getByRole('button', { name: 'Rotasi auth key' }).click();
  await page.getByText('aktif · v2').waitFor({ timeout: 60000 });
  await expectWalletIdentity(1);
  expect(true, 'voluntary auth-key rotation (v2)');

  await page.getByRole('button', { name: 'Simulasikan perangkat hilang' }).click();
  await page.getByRole('button', { name: 'Ya, hilang' }).click();

  const junk = await fetch(`${API}/api/recovery/initiate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      did,
      newAuthKey: `0x${'1'.repeat(40)}`,
      newRecoveryKey: `0x${'2'.repeat(40)}`,
      newShareRoot: `0x${'3'.repeat(64)}`,
      threshold: 2,
      shareCount: 3,
    }),
  });
  expect(junk.status === 201, 'an attacker opened a recovery request for the DID');

  await page.getByRole('button', { name: 'Buka pemulihan' }).first().click();
  await page.getByText('Ada permintaan pemulihan yang bukan dari perangkat ini').waitFor({ timeout: 30000 });
  expect(
    await page.getByRole('button', { name: 'Mulai permintaan pemulihan' }).isDisabled(),
    'the foreign request is shown and blocks a new one',
  );
  await pace();
  await page.getByRole('button', { name: 'Batalkan lewat guardian (recovery key)' }).click();
  const foreignCode = (await page.getByText(codeRe).first().textContent()).trim();
  expect(codeRe.test(foreignCode), `ticket on the foreign request: ${foreignCode}`);
  await shot('06-foreign-request.png');

  await guardiansApprove(foreignCode, ['g1', 'g2', 'g4']);
  await shot('05-guardian.png');

  await tab('Pemulihan');
  await enabled('Rekonstruksi recovery key', 30000);
  await pace();
  await page.getByRole('button', { name: 'Rekonstruksi recovery key & batalkan' }).click();
  await page
    .getByText('Ada permintaan pemulihan yang bukan dari perangkat ini')
    .waitFor({ state: 'detached', timeout: 60000 });
  expect(true, 'the foreign request was cancelled with the rebuilt recovery key');

  await pace();
  if (useMetaMask) walletIndex = 2;
  await page.getByRole('button', { name: 'Mulai permintaan pemulihan' }).click();
  await page.getByText('Kode verifikasi tiket', { exact: true }).waitFor({ timeout: 60000 });
  const ownCode = (await page.locator('.did-block .metric-value').first().textContent()).trim();
  expect(codeRe.test(ownCode), `own request opened, ticket ${ownCode}`);
  await shot('07-recovery-pending.png');

  await guardiansApprove(ownCode, ['g2', 'g3', 'g5']);
  await tab('Pemulihan');
  await enabled('Ambil share, rekonstruksi', 90000);
  await pace();
  await page.getByRole('button', { name: /Ambil share, rekonstruksi/ }).click();
  await page.getByRole('heading', { name: 'Akun dipulihkan' }).waitFor({ timeout: 90000 });
  await expectWalletIdentity(2);
  expect(true, 'account recovered: shares released, reconstructed on the device, key rotated');
  await shot('03-recovery.png');

  if (useMetaMask) {
    await tab('Aplikasi');
    const [oldSession] = await Promise.all([
      page.waitForResponse((response) => response.url().endsWith('/api/auth/session')),
      page.getByRole('button', { name: 'Cek sesi aktif' }).first().click(),
    ]);
    expect(
      oldSession.status() === 401 && (await oldSession.json()).code === 'session_revoked',
      'the session issued to the old wallet account is revoked',
    );
    for (const app of ['Portal Klinik', 'Pasar Digital']) {
      const panel = page.locator('section.app').filter({ has: page.getByRole('heading', { name: app }) });
      const [verified] = await Promise.all([
        page.waitForResponse((response) => response.url().endsWith('/api/auth/verify')),
        panel.getByRole('button', { name: 'Login ulang' }).click(),
      ]);
      expect(
        verified.ok() && (await verified.json()).session.authKey.toLowerCase() === wallets[2].address.toLowerCase(),
        `${app} accepts the recovered wallet account`,
      );
    }
  }

  await tab('Riwayat');
  await page.getByText('Pemulihan dieksekusi').first().waitFor({ timeout: 30000 });
  const text = await page.locator('main').innerText();
  for (const event of ['DID terdaftar', 'Auth key dirotasi', 'Permintaan pemulihan dibuka', 'Pemulihan dibatalkan', 'Pemulihan dieksekusi']) {
    expect(text.includes(event), `audit trail shows "${event}"`);
  }
  await shot('04-audit.png');

  expect(pageErrors.length === 0, `no page errors (${pageErrors.join(' | ') || 'none'})`);
  log('UI RUN PASSED');
} catch (error) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'failure.png'), fullPage: true }).catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
