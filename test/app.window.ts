import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test } from '@playwright/test';
import { standIn } from './stand-in';

/** Set to try the installed program instead of the built files. */
const installed = process.env.CONNECTOR_PROGRAM;

test('shows what Tally holds, connects to an app, and remembers it', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'connector-window-'));
  const tally = await standIn();
  const sent: string[] = [];
  const app = createServer((request, response) => {
    sent.push(request.url ?? '');
    request.resume().on('end', () => response.writeHead(204).end());
  });
  await new Promise<void>((done) => app.listen(0, '127.0.0.1', done));
  const file = join(folder, 'connection.json');
  const url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/tally`;
  await writeFile(file, JSON.stringify({ name: 'Test app, Calicut', url, key: 'secret-key' }));

  const start = async () => {
    const program = await electron.launch({
      ...(installed
        ? { executablePath: installed }
        : {
            args: [
              '.',
              ...(process.platform === 'linux' ? ['--no-sandbox', '--password-store=basic'] : []),
            ],
          }),
      env: { ...process.env, CONNECTOR_FOLDER: join(folder, 'settings') } as Record<string, string>,
    });
    return { program, page: await program.firstWindow() };
  };

  const first = await start();
  const { page } = first;
  // Nothing is on the usual port of Tally on this computer.
  await expect(page.getByText(/Nothing answers at/)).toBeVisible();
  await expect(page.getByText('How to open the connection in Tally')).toBeVisible();
  await page.getByText('Tally has another address or port').click();
  await page.getByLabel('Address of Tally').fill(tally.url);
  await page.getByRole('button', { name: 'Use this' }).click();
  await expect(page.getByText(/Company: Trial Traders/)).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Foil roll 9" & box' })).toBeVisible();
  await page.getByRole('tab', { name: 'Unpaid invoices (3)' }).click();
  await expect(page.getByRole('cell', { name: 'INV/26/0101' })).toBeVisible();
  await expect(page.getByText(/17,800.50 still to pay/)).toBeVisible();

  await first.program.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, file);
  await page.getByRole('button', { name: 'Choose the connection file' }).click();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  expect(sent).toEqual(['/tally/reading']);
  if (process.env.CONNECTOR_PICTURE) {
    await page.screenshot({ path: process.env.CONNECTOR_PICTURE });
  }
  await first.program.close();
  // The key is not on the disk in the open.
  if (process.platform === 'win32') {
    const saved = await readFile(join(folder, 'settings', 'settings.json'), 'utf8');
    expect(saved).toContain('Test app, Calicut');
    expect(saved).not.toContain('secret-key');
  }

  const second = await start();
  if (installed) await expect(second.page.getByLabel('Start with Windows')).toBeChecked();
  await expect(second.page.getByText(/Test app, Calicut/)).toBeVisible();
  await expect(second.page.getByText('Connected', { exact: true })).toBeVisible();
  await second.program.close();
  tally.server.close();
  app.close();
});
