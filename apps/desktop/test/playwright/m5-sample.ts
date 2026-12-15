import { extract } from '@electron-internal/extract-zip';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const samples = {
  crm: 'crm-overflow/crm-long-name.json',
  mobile: 'reopened/mobile-edit-text-20.json',
};

export async function m5Sample(name: keyof typeof samples): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'm5-sample-'));
  try {
    const archive = path.resolve(
      __dirname,
      '../../../../docs/acceptance/m5-evidence.zip',
    );
    await extract(archive, { dir });
    return await readFile(path.join(dir, samples[name]), 'utf8');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
