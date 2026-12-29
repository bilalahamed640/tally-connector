import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { standIn } from './stand-in';

const installed = process.env.TRIAL_PROGRAM;

test('the trial program changes the stock of a test company, once', async () => {
  test.skip(!installed && !process.env.TRIAL_BUILT, 'Needs "node build.mjs --trial"');
  const folder = await mkdtemp(join(tmpdir(), 'connector-trial-'));
  const tally = await standIn();
  const program = await electron.launch({
    ...(installed
      ? { executablePath: installed }
      : { args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])] }),
    env: { ...process.env, CONNECTOR_FOLDER: folder } as Record<string, string>,
  });
  const page = await program.firstWindow();
  await page.getByText('Tally has another address or port').click();
  await page.getByLabel('Address of Tally').fill(tally.url);
  await page.getByRole('button', { name: 'Use this' }).click();
  await expect(page.getByText(/Company: Trial Traders/)).toBeVisible();

  await page.getByLabel('Type the name of the test company').fill('Trial Traders');
  await page.locator('#trial-item').selectOption('Paper cup, 250 ml');
  await page.getByLabel('New stock').fill('1,250');
  await page.getByLabel('Day of the entry').fill('2026-12-02');
  await page.getByRole('button', { name: 'Look at the change' }).click();
  await expect(page.getByText('1200 to 1250 pcs (+50)')).toBeVisible();
  expect(tally.entries).toHaveLength(0);

  await page.getByRole('button', { name: 'Write it to Tally' }).click();
  await expect(page.getByText('Written as Stock Journal 1. Tally now has 1250 pcs.')).toBeVisible();
  await expect(page.getByRole('cell', { name: '1250 pcs' })).toBeVisible();
  await page.getByRole('button', { name: 'Send it again' }).click();
  await expect(page.getByText(/Nothing was added/)).toBeVisible();
  expect(tally.entries).toHaveLength(1);
  if (process.env.TRIAL_PICTURE) await page.screenshot({ path: process.env.TRIAL_PICTURE });
  await program.close();
  tally.server.close();
});
