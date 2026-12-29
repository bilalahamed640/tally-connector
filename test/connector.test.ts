import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readSheet } from 'read-excel-file/node';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { Connector, pauseAfter, START, type Settings, type State } from '../src/connector.js';
import { saveLists } from '../src/files.js';
import { checkAddress, readConnection } from '../src/send.js';
import { loadSettings, saveSettings, type Lock } from '../src/settings.js';
import { ANSWERS, standIn, type StandIn } from './stand-in.js';

let tally: StandIn;
let app: Server;
let url: string;
let folder: string;
let calls: { path?: string; key?: string; body: Record<string, unknown> }[];
let status = 204;
let connector: Connector | undefined;
let saved: Settings | undefined;
let shown: State[];

beforeEach(async () => {
  tally = await standIn();
  calls = [];
  status = 204;
  shown = [];
  saved = undefined;
  folder = await mkdtemp(join(tmpdir(), 'connector-'));
  app = createServer((request, response) => {
    let text = '';
    request.on('data', (part: Buffer) => (text += part.toString()));
    request.on('end', () => {
      const body = JSON.parse(text) as Record<string, unknown>;
      calls.push({ path: request.url, key: request.headers.authorization, body });
      response.writeHead(status).end(status === 204 ? '' : '{"message":"Not this company."}');
    });
  });
  await new Promise<void>((done) => app.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/hooks/tally`;
});
afterEach(async () => {
  connector?.stop();
  tally.server.close();
  app.close();
  await rm(folder, { recursive: true });
});

const start = (settings: Partial<Settings> = {}) =>
  (connector = new Connector(
    { ...START, tally: tally.url, ...settings },
    (s) => (saved = s),
    (s) => shown.push(s),
  ));
const connection = () => ({ name: 'Test app', url, key: 'secret-key' });

test('reads Tally without an app, and only asks it to export', async () => {
  const c = start();
  await c.now();
  expect(c.state).toMatchObject({
    tally: { ok: true, company: 'Trial Traders', problem: '' },
    counts: { items: 5, customers: 3, bills: 3 },
    totals: { stock: 6090.5, owed: 16100.5, bills: 17800.5 },
    app: null,
  });
  expect(calls).toEqual([]);
  expect(tally.asked).toHaveLength(4);
  for (const xml of tally.asked) {
    expect(xml.match(/<TALLYREQUEST>[^<]*/g)).toEqual(['<TALLYREQUEST>Export']);
    expect(xml).not.toMatch(/import|TALLYMESSAGE|ACTION/i);
  }
});

test('sends everything to the app, and never shows the key', async () => {
  const c = start({ connection: connection() });
  await c.now();
  expect(calls.map((x) => [x.path, x.key])).toEqual([
    ['/hooks/tally/reading', 'Bearer secret-key'],
  ]);
  expect(calls[0]?.body).toMatchObject({ company: 'Trial Traders' });
  expect((calls[0]?.body.bills as unknown[] | undefined)?.[0]).toEqual({
    customer: 'Sample Bakery & Sons',
    number: 'INV/26/0101',
    day: '2026-11-01',
    dueOn: '2026-12-01',
    balance: '10000.25',
  });
  expect(c.state.app).toMatchObject({ name: 'Test app', ok: true });
  expect(JSON.stringify(shown)).not.toContain('secret-key');
});

test('sends again only when something changed, or when Tally is back', async () => {
  const c = start({ connection: connection() });
  await c.now();
  await c.now();
  expect(calls).toHaveLength(1);
  const { change } = c.state.tally;

  tally.answers['Our Items'] = (ANSWERS['Our Items'] ?? '').replace(' 1,200 pcs', ' 1,150 pcs');
  await c.now();
  expect(calls).toHaveLength(2);
  expect((calls[1]?.body.items as { stock: number }[] | undefined)?.[0]?.stock).toBe(1150);
  expect(c.state.tally.change).toBe(change + 1);

  tally.answers['Our Companies'] = '';
  await c.now();
  tally.answers['Our Companies'] = ANSWERS['Our Companies'] ?? '';
  await c.now();
  expect(calls.map((x) => x.path?.split('/').at(-1))).toEqual([
    'reading',
    'reading',
    'problem',
    'reading',
  ]);
});

test('reads every minute, and less often when Tally is slow', () => {
  expect([50, 3000, 10_000, 600_000].map(pauseAfter)).toEqual([60_000, 60_000, 200_000, 900_000]);
});

test('tells the app when Tally is off, and keeps showing the last lists', async () => {
  const c = start({ connection: connection() });
  await c.now();
  tally.server.close();
  tally.server.closeAllConnections();
  await c.now();
  expect(c.state).toMatchObject({ tally: { ok: false }, counts: { items: 5 } });
  expect(calls.at(-1)).toMatchObject({
    path: '/hooks/tally/problem',
    body: { say: expect.stringContaining('Nothing answers') },
  });
});

test('shows why the app refused, and stops with a key that was taken back', async () => {
  const c = start({ connection: connection() });
  status = 409;
  await c.now();
  expect(c.state.app).toMatchObject({ ok: false, problem: 'Not this company.' });
  status = 401;
  await c.now();
  expect(c.state.app?.problem).toContain('does not accept this connection');
  const before = calls.length;
  await c.now();
  expect(calls).toHaveLength(before);
  status = 204;
  await c.connect(connection());
  expect(c.state.app?.ok).toBe(true);
  await c.connect(null);
  expect([c.state.app, saved?.connection]).toEqual([null, null]);
});

test('asks which company when two are open', async () => {
  tally.server.close();
  tally = await standIn({
    ...ANSWERS,
    'Our Companies': (ANSWERS['Our Companies'] ?? '').replace(
      /<COMPANY NAME.*<\/COMPANY>/,
      '<COMPANY NAME="A &amp; Co"/><COMPANY NAME="B"/>',
    ),
  });
  const c = start();
  await c.now();
  expect(c.state.tally).toMatchObject({ ok: false, open: ['A & Co', 'B'] });
  await c.change({ company: 'A & Co' });
  expect(c.state.tally).toMatchObject({ ok: true, company: 'A & Co' });
  expect(tally.asked.at(-1)).toContain('<SVCURRENTCOMPANY>A &amp; Co</SVCURRENTCOMPANY>');
  await c.change({ company: 'C' });
  expect(c.state).toMatchObject({ tally: { ok: false }, counts: { items: 0 } });
});

test('does not ask Tally twice at the same time', async () => {
  const c = start();
  await Promise.all([c.now(), c.now()]);
  expect(tally.asked).toHaveLength(4);
});

test('saves the lists as Excel files, with the answers of Tally', async () => {
  const c = start();
  await c.now();
  const place = await saveLists(folder, c);
  expect((await readSheet(join(place, 'Unpaid invoices.xlsx'))).slice(0, 2)).toEqual([
    ['Customer', 'Invoice number', 'Invoice date', 'Due date', 'Still to pay'],
    ['Sample Bakery & Sons', 'INV/26/0101', '01/11/2026', '01/12/2026', 10000.25],
  ]);
  expect(await readdir(join(place, 'Answers of Tally'))).toHaveLength(4);
});

test('keeps the settings, with the key locked', async () => {
  const lock: Lock = {
    close: (text) => Buffer.from(text).toString('base64'),
    open: (text) => Buffer.from(text, 'base64').toString(),
  };
  const path = join(folder, 'deeper', 'settings.json');
  expect(loadSettings(path, lock)).toEqual(START);
  const settings = { ...START, company: 'B', connection: connection() };
  saveSettings(path, settings, lock);
  expect(await readFile(path, 'utf8')).not.toContain('secret-key');
  expect(loadSettings(path, lock)).toEqual(settings);
});

test('takes only a connection file with an address that is safe', () => {
  const file = (to: string) => JSON.stringify({ name: 'App', url: to, key: 'k' });
  expect(readConnection(file('https://app.example.com/x')).name).toBe('App');
  for (const fine of ['http://localhost:3000', 'http://192.168.1.4']) {
    expect(() => readConnection(file(fine))).not.toThrow();
  }
  for (const open of ['http://app.example.com', 'http://10.example.com', 'ftp://localhost']) {
    expect(() => checkAddress(open)).toThrow('https');
  }
  for (const wrong of ['', '[]', '{"name":"App"}']) {
    expect(() => readConnection(wrong)).toThrow('not a connection file');
  }
});
