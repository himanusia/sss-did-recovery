import { ethers, network } from 'hardhat';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

async function main() {
  const delay = Number(process.env.RECOVERY_DELAY_SECONDS ?? '60');
  if (!Number.isInteger(delay) || delay < 0) throw new Error('RECOVERY_DELAY_SECONDS must be >= 0');
  // How long a request stays executable after its timelock. After that it
  // expires, so an abandoned or junk request cannot block the DID for good.
  const window = Number(process.env.RECOVERY_WINDOW_SECONDS ?? '3600');
  if (!Number.isInteger(window) || window <= 0) throw new Error('RECOVERY_WINDOW_SECONDS must be > 0');

  const factory = await ethers.getContractFactory('DIDRegistry');
  const registry = await factory.deploy(delay, window);
  await registry.waitForDeployment();

  const address = await registry.getAddress();
  const receipt = await registry.deploymentTransaction()?.wait();
  const deployment = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    address,
    recoveryDelay: delay,
    recoveryWindow: window,
    deployBlock: receipt?.blockNumber ?? 0,
    deployedAt: new Date().toISOString(),
  };

  const dir = join(__dirname, '..', 'deployments');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${network.name}.json`), `${JSON.stringify(deployment, null, 2)}\n`);

  console.log(JSON.stringify(deployment));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
