import { escape, send, ASK } from './ask.js';
import { readCompanies, readEntries, readItems, type Item } from './read.js';

/**
 * Only in the trial program, never in the connector itself: puts one stock change into a test
 * company of Tally. The build leaves this file out of the connector, and a test checks that.
 *
 * Tally has no "set the stock to 50". A change is an entry, here a Stock Journal with the difference.
 */
export interface Change {
  /** Stands in the entry in Tally, so that it can be found again. */
  id: string;
  company: string;
  item: string;
  unit: string;
  before: number;
  after: number;
  /** 2026-12-01 */
  day: string;
  rate: number;
  /** "sending" is written down before the call, so that a crash in between is not forgotten. */
  state: 'ready' | 'sending' | 'refused' | 'written';
  /** The number of the entry in Tally. */
  number: string;
  say: string;
}

/** A test company is small. A real one is not written to, even when its name is typed. */
const MOST_ITEMS = 100;
const near = (a: number, b: number) => Math.abs(a - b) < 0.0005;
const round = (n: number) => Math.round(n * 1000) / 1000;

export class Writer {
  constructor(
    private readonly tally: string,
    private readonly changes: Change[],
    private readonly save: (changes: Change[]) => void,
  ) {
    if (!['localhost', '127.0.0.1'].includes(new URL(tally).hostname)) {
      throw new Error('The trial writes only to a Tally on this computer.');
    }
  }

  /** Works out the entry. Nothing is written yet. */
  async prepare(
    id: string,
    { company, item: name, after, day }: Pick<Change, 'company' | 'item' | 'after' | 'day'>,
  ): Promise<Change> {
    if (!/^\d{4}-\d\d-\d\d$/.test(day)) throw new Error('Choose the day of the entry.');
    if (!Number.isFinite(after) || after < 0) throw new Error('Enter the new stock as a number.');
    const item = await this.item(company, name);
    const before = item.stock ?? 0;
    if (near(before, after)) throw new Error(`The stock is ${before} already.`);
    const change: Change = {
      id,
      company,
      item: item.name,
      unit: item.unit,
      before,
      after: round(after),
      day,
      // What the item costs now, so that the value of the stock moves with its quantity.
      rate: before > 0 ? Math.max(0, Math.round((item.value / before) * 100) / 100) : 0,
      state: 'ready',
      number: '',
      say: '',
    };
    this.changes.push(change);
    this.save(this.changes);
    return change;
  }

  /** Writes the change once. Sending it again only looks it up. */
  async write(id: string): Promise<Change> {
    const change = this.changes.find((c) => c.id === id);
    if (!change) throw new Error('This change is not known.');
    await this.testCompany(change.company);
    const there = await this.find(change);
    if (there) {
      return this.keep(change, {
        state: 'written',
        number: there,
        say: `It is in Tally already, as Stock Journal ${there}. Nothing was added.`,
      });
    }
    if (change.state === 'written') {
      throw new Error(
        'This change was written before, but its entry is not found in Tally. It is not sent again.',
      );
    }
    const { stock } = await this.item(change.company, change.item);
    if (stock === null || !near(stock, change.before)) {
      throw new Error(`The stock changed to ${stock} in the meantime. Make a new change.`);
    }

    this.keep(change, { state: 'sending', say: '' });
    const answer = readAnswer(await send(this.tally, entryOf(change)));
    if (!answer.created) {
      this.keep(change, { state: 'refused', say: answer.problem });
      throw new Error(answer.problem);
    }
    // From here on it counts as written, whatever happens next.
    this.keep(change, { state: 'written' });
    const number = await this.find(change);
    const now = (await this.item(change.company, change.item)).stock;
    const where = number
      ? `Written as Stock Journal ${number}.`
      : 'Tally says that it is written, but the entry was not found again.';
    return this.keep(change, {
      number,
      say:
        now !== null && near(now, change.after)
          ? `${where} Tally now has ${now} ${change.unit}.`
          : `${where} Tally shows ${now} ${change.unit}, not ${change.after}. Look at the entry in Tally.`,
    });
  }

  private keep(change: Change, now: Partial<Change>): Change {
    Object.assign(change, now);
    this.save(this.changes);
    return change;
  }

  private async item(company: string, name: string): Promise<Item> {
    const items = await this.testCompany(company);
    const item = items.find((i) => i.name === name);
    if (!item) throw new Error(`"${name}" is not an item of ${company}.`);
    if (item.stock === null || !item.unit) {
      throw new Error(`The stock "${item.stockText}" is not one number. Choose another item.`);
    }
    return item;
  }

  /** Only when the test company is the one and only open company, so nothing can go astray. */
  private async testCompany(company: string): Promise<Item[]> {
    const open = readCompanies(await send(this.tally, ASK.companies()));
    if (open.length !== 1 || open[0] !== company) {
      throw new Error(
        `Only the test company "${company}" may be open in Tally. Open now: ${open.join(', ') || 'none'}.`,
      );
    }
    const items = readItems(await send(this.tally, ASK.items(company)));
    if (items.length > MOST_ITEMS) {
      throw new Error(`${company} has ${items.length} items. That looks like a real company.`);
    }
    return items;
  }

  /** The number of the entry in Tally, or nothing. */
  private async find(change: Change): Promise<string> {
    const entries = readEntries(await send(this.tally, lookFor(change)));
    const found = entries.find((e) => e.note.includes(change.id));
    return found ? found.number || 'without a number' : '';
  }
}

const compact = (day: string) => day.replaceAll('-', '');

export const lookFor = ({ id, company, day }: Change) =>
  `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>Our Entries</ID></HEADER>` +
  `<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>${escape(company)}</SVCURRENTCOMPANY>` +
  `<SVFROMDATE TYPE="Date">${compact(day)}</SVFROMDATE><SVTODATE TYPE="Date">${compact(day)}</SVTODATE></STATICVARIABLES>` +
  `<TDL><TDLMESSAGE><COLLECTION NAME="Our Entries" ISMODIFY="No"><TYPE>Voucher</TYPE><FETCH>Date, VoucherNumber, VoucherTypeName, Narration</FETCH><FILTER>OurMark</FILTER></COLLECTION>` +
  `<SYSTEM TYPE="Formulae" NAME="OurMark">$Narration CONTAINS "${id}"</SYSTEM></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;

export function entryOf({ id, company, item, unit, before, after, day, rate }: Change): string {
  const more = after > before;
  const pieces = round(Math.abs(after - before));
  const value = (Math.round(pieces * rate * 100) / 100).toFixed(2);
  const quantity = `<ACTUALQTY>${pieces} ${escape(unit)}</ACTUALQTY><BILLEDQTY>${pieces} ${escape(unit)}</BILLEDQTY>`;
  // What comes in is a debit, which Tally writes below zero.
  const amount = `<AMOUNT>${more ? '-' : ''}${value}</AMOUNT>`;
  const list = more ? 'INVENTORYENTRIESIN.LIST' : 'INVENTORYENTRIESOUT.LIST';
  return (
    `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Import</TALLYREQUEST><TYPE>Data</TYPE><ID>Vouchers</ID></HEADER>` +
    `<BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${escape(company)}</SVCURRENTCOMPANY></STATICVARIABLES></DESC>` +
    `<DATA><TALLYMESSAGE><VOUCHER REMOTEID="${id}" VCHTYPE="Stock Journal" ACTION="Create" OBJVIEW="Consumption Voucher View">` +
    `<DATE>${compact(day)}</DATE><EFFECTIVEDATE>${compact(day)}</EFFECTIVEDATE><VOUCHERTYPENAME>Stock Journal</VOUCHERTYPENAME>` +
    `<PERSISTEDVIEW>Consumption Voucher View</PERSISTEDVIEW><NARRATION>Trial of the connector, change ${id}</NARRATION>` +
    `<${list}><STOCKITEMNAME>${escape(item)}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${more ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>` +
    `<RATE>${rate.toFixed(2)}/${escape(unit)}</RATE>${amount}${quantity}` +
    `<BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME>${amount}${quantity}</BATCHALLOCATIONS.LIST>` +
    `</${list}></VOUCHER></TALLYMESSAGE></DATA></BODY></ENVELOPE>`
  );
}

/** Tally counts what it did with the entry. A refused one has a reason only sometimes. */
export function readAnswer(xml: string): { created: boolean; problem: string } {
  const count = (tag: string) => Number(new RegExp(`<${tag}>\\s*(\\d+)`, 'i').exec(xml)?.[1] ?? 0);
  if (count('CREATED') === 1) return { created: true, problem: '' };
  const why = /<LINEERROR>([^<]*)/i.exec(xml)?.[1]?.trim();
  const unlike = xml.replace(/\s+/g, ' ').slice(0, 300);
  return {
    created: false,
    problem: why
      ? `Tally refused the entry: ${why}`
      : count('EXCEPTIONS')
        ? 'Tally put the entry aside and did not write it. In Educational Mode the day must be the 1st, 2nd or 31st.'
        : `Tally did not write the entry. Its answer: ${unlike}`,
  };
}
