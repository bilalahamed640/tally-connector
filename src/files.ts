import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import writeExcel from 'write-excel-file/node';
import type { Connector } from './connector.js';

type Row = (string | number | null)[];

/** Saves the lists as Excel files, and what Tally answered word for word. */
export async function saveLists(folder: string, connector: Connector): Promise<string> {
  const { items, customers, bills } = connector.lists;
  const place = join(folder, 'From Tally');
  await mkdir(join(place, 'Answers of Tally'), { recursive: true });
  const files: [name: string, titles: string[], rows: Row[]][] = [
    [
      'Items',
      ['Name', 'Group', 'Counted in', 'Stock', 'As in Tally', 'Value'],
      items.map((i) => [i.name, i.group, i.unit, i.stock, i.stockText, i.value]),
    ],
    [
      'Customers',
      ['Name', 'Contact person', 'Phone', 'GST number', 'Address', 'Credit days', 'Balance'],
      customers.map((c) => [
        c.name,
        c.contact,
        c.phone,
        c.gstNumber,
        c.address,
        c.creditDays,
        c.balance,
      ]),
    ],
    [
      'Unpaid invoices',
      ['Customer', 'Invoice number', 'Invoice date', 'Due date', 'Still to pay'],
      bills
        .filter((b) => b.balance > 0)
        .map((b) => [b.customer, b.number, forExcel(b.day), forExcel(b.dueOn), b.balance]),
    ],
  ];
  for (const [name, titles, rows] of files) {
    await writeExcel([titles.map((value) => ({ value, fontWeight: 'bold' as const })), ...rows], {
      sheet: name,
      stickyRowsCount: 1,
      columns: titles.map(() => ({ width: 22 })),
    }).toFile(join(place, `${name}.xlsx`));
  }
  for (const [question, answer] of connector.raw) {
    await writeFile(join(place, 'Answers of Tally', `${question}.xml`), answer);
  }
  return place;
}

/** 2026-12-31 as 31/12/2026. */
const forExcel = (day: string) => day.split('-').toReversed().join('/');
