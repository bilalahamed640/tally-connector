import { expect, test } from 'vitest';
import {
  readAmount,
  readBills,
  readCompanies,
  readCustomers,
  readDay,
  readItems,
  readQuantity,
} from '../src/read.js';
import { ANSWERS } from './stand-in.js';

const answer = (id: string) => ANSWERS[id] ?? '';

test('items with their stock and value', () => {
  const items = readItems(answer('Our Items'));
  expect(items.map((i) => [i.name, i.unit, i.stock, i.value])).toEqual([
    ['Paper cup, 250 ml', 'pcs', 1200, 1800],
    ['Foil roll 9" & box', 'Rol', 40.5, 4050.5],
    ['Carry bag', 'box of 100 pcs', null, 250],
    ['Sold too many', 'nos', -5, -10],
    ['Never bought', 'kgs', 0, 0],
  ]);
  expect(items[0]?.group).toBe('Primary');
});

test('customers with what they owe', () => {
  const [bakery, hotel, early] = readCustomers(answer('Our Customers'));
  expect(bakery).toEqual({
    name: 'Sample Bakery & Sons',
    contact: '',
    phone: '9000000001',
    gstNumber: '32AAAAA0000A1Z5',
    address: '1 Sample Road, Calicut',
    creditDays: 30,
    balance: 11800.5,
  });
  expect([hotel?.phone, hotel?.balance]).toEqual(['', 5000]);
  expect(early?.balance).toBe(-700);
});

test('unpaid invoices, also when one has no due date', () => {
  expect(readBills(answer('Bills Receivable'))).toEqual([
    {
      customer: 'Sample Bakery & Sons',
      number: 'INV/26/0101',
      day: '2026-11-01',
      dueOn: '2026-12-01',
      balance: 10000.25,
    },
    {
      customer: 'Sample Bakery & Sons',
      number: 'INV/26/0140',
      day: '2026-12-01',
      dueOn: '2026-12-31',
      balance: 1800.25,
    },
    {
      customer: 'Sample Hotel',
      number: '0142',
      day: '2026-12-02',
      dueOn: '2026-12-02',
      balance: 6000,
    },
    {
      customer: 'Paid Early',
      number: 'ADV-1',
      day: '2026-12-02',
      dueOn: '2026-12-02',
      balance: -700,
    },
  ]);
  expect(readBills('<ENVELOPE></ENVELOPE>')).toEqual([]);
});

test('the ways Tally writes amounts, quantities and dates', () => {
  expect(['-1,250.50', '1250.50 Dr', '1250.5 Cr', '(-)10', ''].map(readAmount)).toEqual([
    -1250.5, -1250.5, 1250.5, -10, 0,
  ]);
  expect(() => readAmount('ten')).toThrow('could not be read');
  expect([' 5 pcs'.trim(), '1.250 kgs', '(-)3 nos', '2 box 5 pcs'].map(readQuantity)).toEqual([
    5,
    1.25,
    -3,
    null,
  ]);
  expect(['1-Apr-26', '01-Apr-2026', '20260401', ''].map(readDay)).toEqual([
    '2026-04-01',
    '2026-04-01',
    '2026-04-01',
    '',
  ]);
  expect(() => readDay('soon')).toThrow('could not be read');
});

test('a problem that Tally reports is passed on, and no wrong list comes out', () => {
  expect(() => readItems('<ENVELOPE><LINEERROR>No such company</LINEERROR></ENVELOPE>')).toThrow(
    'Tally answered: No such company',
  );
  expect(() => readBills('<RESPONSE>Unknown Request</RESPONSE>')).toThrow('not from Tally');
  expect(() => readCompanies('<html></html>')).toThrow('not from Tally');
});

test('a large list with many & signs is read whole', () => {
  const one = '<STOCKITEM NAME="A &amp; B"><BASEUNITS>pcs</BASEUNITS></STOCKITEM>';
  const many = answer('Our Items').replace(/<STOCKITEM[\s\S]*<\/STOCKITEM>/, one.repeat(20_000));
  expect(readItems(many)).toHaveLength(20_000);
});
