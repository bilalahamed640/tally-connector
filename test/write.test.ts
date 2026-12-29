import { afterEach, beforeEach, expect, test } from 'vitest';
import { entryOf, readAnswer, Writer, type Change } from '../src/write.js';
import { ANSWERS, standIn, type StandIn } from './stand-in.js';

let tally: StandIn;
let changes: Change[];
let states: string[];
let writer: Writer;
const CUP = 'Paper cup, 250 ml';
const wish = { company: 'Trial Traders', item: CUP, after: 1250, day: '2026-12-02' };

beforeEach(async () => {
  tally = await standIn();
  changes = [];
  states = [];
  writer = new Writer(tally.url, changes, (all) => states.push(all.at(-1)?.state ?? ''));
});
afterEach(() => tally.server.close());

test('writes the difference as one entry, and gives its number', async () => {
  expect(await writer.prepare('id-1', wish)).toMatchObject({ before: 1200, rate: 1.5 });
  expect(tally.entries).toEqual([]);
  expect(await writer.write('id-1')).toMatchObject({
    state: 'written',
    number: '1',
    say: 'Written as Stock Journal 1. Tally now has 1250 pcs.',
  });
  expect(states).toEqual(['ready', 'sending', 'written', 'written']);
  const { xml = '' } = tally.entries[0] ?? {};
  expect(xml).toContain('<ACTUALQTY>50 pcs</ACTUALQTY>');
  expect(xml).toContain('<INVENTORYENTRIESIN.LIST>');
  expect(xml).toContain('<AMOUNT>-75.00</AMOUNT>');
  expect(xml).toContain('<SVCURRENTCOMPANY>Trial Traders</SVCURRENTCOMPANY>');
});

test('takes out what is less, with names that have signs', () => {
  const xml = entryOf({
    ...wish,
    id: 'x',
    item: 'Foil 9" & box',
    unit: 'Rol',
    before: 40.5,
    after: 40.2,
    rate: 100,
    state: 'ready',
    number: '',
    say: '',
  });
  expect(xml).toContain('<INVENTORYENTRIESOUT.LIST><STOCKITEMNAME>Foil 9" &amp; box<');
  expect(xml).toContain('<AMOUNT>30.00</AMOUNT><ACTUALQTY>0.3 Rol</ACTUALQTY>');
});

test('never adds the same change twice', async () => {
  await writer.prepare('id-1', wish);
  await writer.write('id-1');
  expect((await writer.write('id-1')).say).toContain('Nothing was added');
  expect(tally.entries).toHaveLength(1);

  // The program stopped before it heard the answer, and starts again.
  const [change] = changes;
  if (change) change.state = 'sending';
  expect(await new Writer(tally.url, changes, () => {}).write('id-1')).toMatchObject({
    state: 'written',
    number: '1',
  });
  expect(tally.entries).toHaveLength(1);

  // Somebody deleted the entry in Tally. That was on purpose, so it does not come back.
  tally.entries.length = 0;
  await expect(writer.write('id-1')).rejects.toThrow('not sent again');
  expect(tally.entries).toHaveLength(0);
});

test('writes only while the test company is the only open one, and small', async () => {
  await expect(writer.prepare('a', { ...wish, company: 'Real Ltd' })).rejects.toThrow(
    'may be open',
  );
  await writer.prepare('id-1', wish);
  const open = ANSWERS['Our Companies'] ?? '';
  tally.answers['Our Companies'] = open.replace(
    '</COLLECTION>',
    '<COMPANY NAME="Real"/></COLLECTION>',
  );
  await expect(writer.write('id-1')).rejects.toThrow('Open now: Trial Traders, Real');
  tally.answers['Our Companies'] = open;
  tally.answers['Our Items'] = (ANSWERS['Our Items'] ?? '').replace(
    '</COLLECTION>',
    `${'<STOCKITEM NAME="x"/>'.repeat(100)}</COLLECTION>`,
  );
  await expect(writer.write('id-1')).rejects.toThrow('looks like a real company');
  expect(tally.entries).toEqual([]);
  expect(() => new Writer('http://192.168.1.4:9000', [], () => {})).toThrow('on this computer');
});

test('does not write when the stock moved in between, or cannot be read', async () => {
  await writer.prepare('id-1', wish);
  tally.answers['Our Items'] = (ANSWERS['Our Items'] ?? '').replace(' 1,200 pcs', ' 1,100 pcs');
  await expect(writer.write('id-1')).rejects.toThrow('changed to 1100');
  await expect(writer.prepare('b', { ...wish, item: 'Carry bag' })).rejects.toThrow(
    'not one number',
  );
  await expect(writer.prepare('c', { ...wish, after: 1100 })).rejects.toThrow('1100 already');
  await expect(writer.prepare('d', { ...wish, after: Number.NaN })).rejects.toThrow('as a number');
  expect(tally.entries).toEqual([]);
});

test('says why Tally refused, and can be tried again', async () => {
  await writer.prepare('id-1', { ...wish, day: '2026-12-15' });
  await expect(writer.write('id-1')).rejects.toThrow('1st, 2nd or 31st');
  expect(changes[0]?.state).toBe('refused');
  expect(readAnswer('<RESPONSE><LINEERROR>No such item</LINEERROR></RESPONSE>').problem).toContain(
    'No such item',
  );
  expect(readAnswer('<RESPONSE>Unknown Request</RESPONSE>').problem).toContain('Unknown Request');
});
