import { XMLParser } from 'fast-xml-parser';

export interface Item {
  name: string;
  group: string;
  unit: string;
  /** Empty when Tally's text could not be read as one number. */
  stock: number | null;
  /** As Tally wrote it. */
  stockText: string;
  /** In rupees. */
  value: number;
}

export interface Customer {
  name: string;
  contact: string;
  phone: string;
  gstNumber: string;
  address: string;
  creditDays: number;
  /** What the customer owes. Below zero when they paid in advance. */
  balance: number;
}

export interface Bill {
  customer: string;
  number: string;
  /** 2026-12-31 */
  day: string;
  dueOn: string;
  /** Still to pay. Below zero for an advance or a return. */
  balance: number;
}

/** Everything that is read from one company. */
export interface Holds {
  company: string;
  items: Item[];
  customers: Customer[];
  bills: Bill[];
}

type Node = { [key: string]: unknown };

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  parseTagValue: false,
  parseAttributeValue: false,
  // Only the five signs of XML itself. They are replaced in clean(), without a limit on how many.
  processEntities: false,
});

const SIGNS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const clean = (raw: string) =>
  raw
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) => {
      if (name) return SIGNS[String(name).toLowerCase()] ?? '';
      const code = dec ? Number(dec) : parseInt(String(hex), 16);
      // Tally marks its own words with the sign 4, which is not allowed in XML.
      return code < 32 || code > 0x10ffff ? ' ' : String.fromCodePoint(code);
    })
    .replace(/\s+/g, ' ')
    .trim();

function parse(xml: string): Node {
  const problem = /<LINEERROR>([^<]*)<\/LINEERROR>/i.exec(xml)?.[1];
  if (problem) throw new Error(`Tally answered: ${clean(problem)}`);
  if (/<STATUS>\s*0\s*<\/STATUS>/i.test(xml)) throw new Error('Tally could not answer this.');
  if (!/<ENVELOPE[\s/>]/i.test(xml)) {
    throw new Error('The answer is not from Tally. Check the address and the port.');
  }
  // Signs that XML does not allow would stop the reading.
  return parser.parse([...xml].filter((c) => c >= ' ' || /\s/.test(c)).join('')) as Node;
}

const isNode = (x: unknown): x is Node => typeof x === 'object' && x !== null && !Array.isArray(x);
const many = (x: unknown): unknown[] => (Array.isArray(x) ? x : x === undefined ? [] : [x]);
const child = (x: unknown, key: string): unknown => (isNode(x) ? x[key] : undefined);

/** The text of a field. Some come as plain text, and some with a type next to it. */
function text(x: unknown): string {
  const [first] = many(x);
  if (isNode(first)) return clean(String(first['#text'] ?? ''));
  return clean(String(first ?? ''));
}

function objects(xml: string, tag: string): Node[] {
  const body = child(child(parse(xml), 'ENVELOPE'), 'BODY');
  const found = child(child(body, 'DATA'), 'COLLECTION');
  if (found === undefined) throw new Error('Tally gave no list. Is a company open?');
  return many(child(found, tag)).filter(isNode);
}

const nameOf = (x: Node) => clean(String(x['@NAME'] ?? '')) || text(x['NAME']);

/**
 * An amount as Tally sends it. What a customer owes is a debit, which Tally sends with a minus, so
 * a debit is below zero here too.
 */
export function readAmount(typed: string): number {
  if (!typed) return 0;
  const [, minus, digits, side] =
    /^(-|\(-\))?\s*([\d,]+(?:\.\d+)?)\s*(dr|cr)?\.?$/i.exec(typed) ?? [];
  if (!digits) throw new Error(`The amount "${typed}" could not be read.`);
  const amount = Number(digits.replaceAll(',', ''));
  return minus || side?.toLowerCase() === 'dr' ? -amount : amount;
}

/** "120.500 kgs" and "120 pcs = 10 box" are read, "2 box 5 pcs" is not one number. */
export function readQuantity(typed: string): number | null {
  if (!typed) return 0;
  const [, minus, digits] =
    /^(-|\(-\))?\s*([\d,]+(?:\.\d+)?)(?:\s*[a-z][^\d=]*)?(?:=.*)?$/i.exec(typed) ?? [];
  if (!digits) return null;
  return Number(digits.replaceAll(',', '')) * (minus ? -1 : 1);
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

/** Reads "1-Apr-26", "1-Apr-2026" and "20260401" as 2026-04-01. */
export function readDay(typed: string): string {
  if (!typed) return '';
  const [, y, m, d] = /^(\d{4})(\d\d)(\d\d)$/.exec(typed) ?? [];
  if (y) return `${y}-${m}-${d}`;
  const [, day, word, year] = /^(\d{1,2})[- ]([a-z]{3})[a-z]*[- ](\d{4}|\d\d)$/i.exec(typed) ?? [];
  const month = MONTHS.indexOf(word?.toLowerCase() ?? '') + 1;
  if (!day || !year || !month) throw new Error(`The date "${typed}" could not be read.`);
  const full = year.length === 2 ? `20${year}` : year;
  return `${full}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;
}

export const readCompanies = (xml: string): string[] =>
  objects(xml, 'COMPANY').map(nameOf).filter(Boolean);

export const readItems = (xml: string): Item[] =>
  objects(xml, 'STOCKITEM').map((x) => {
    const stockText = text(x['CLOSINGBALANCE']);
    return {
      name: nameOf(x),
      group: text(x['PARENT']),
      unit: text(x['BASEUNITS']),
      stock: readQuantity(stockText),
      stockText,
      value: -readAmount(text(x['CLOSINGVALUE'])) || 0,
    };
  });

export const readCustomers = (xml: string): Customer[] =>
  objects(xml, 'LEDGER').map((x) => ({
    name: nameOf(x),
    contact: text(x['LEDGERCONTACT']),
    phone: readPhone(text(x['LEDGERMOBILE'])) || readPhone(text(x['LEDGERPHONE'])),
    gstNumber: text(x['PARTYGSTIN']),
    address: many(child(many(x['ADDRESS.LIST'])[0], 'ADDRESS'))
      .map((line) => text(line))
      .filter(Boolean)
      .join(', '),
    creditDays: Number.parseInt(text(x['BILLCREDITPERIOD']), 10) || 0,
    balance: -readAmount(text(x['CLOSINGBALANCE'])) || 0,
  }));

/** Entries that carry our mark. An empty list is an answer too, unlike for the other lists. */
export function readEntries(xml: string): { number: string; note: string }[] {
  const data = child(child(child(parse(xml), 'ENVELOPE'), 'BODY'), 'DATA');
  if (data === undefined) throw new Error('Tally did not say whether the entry is there.');
  return many(child(child(data, 'COLLECTION'), 'VOUCHER'))
    .filter(isNode)
    .map((x) => ({ number: text(x['VOUCHERNUMBER']), note: text(x['NARRATION']) }));
}

/** The last ten digits, without +91 and spaces. */
function readPhone(typed: string): string {
  const digits = typed.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

/**
 * The report has no box around each invoice: its fields only follow each other. So the text is cut
 * where the next invoice starts, and a field that is missing can't move to the wrong invoice.
 */
export function readBills(xml: string): Bill[] {
  parse(xml);
  return [...xml.matchAll(/<BILLFIXED>[\s\S]*?(?=<BILLFIXED>|<\/ENVELOPE>)/gi)].map(([part]) => {
    const bill = parse(`<ENVELOPE>${part}</ENVELOPE>`)['ENVELOPE'];
    const fixed = child(bill, 'BILLFIXED');
    const day = readDay(text(child(fixed, 'BILLDATE')));
    return {
      customer: text(child(fixed, 'BILLPARTY')),
      number: text(child(fixed, 'BILLREF')),
      day,
      dueOn: readDay(text(child(bill, 'BILLDUE'))) || day,
      balance: -readAmount(text(child(bill, 'BILLCL'))) || 0,
    };
  });
}
