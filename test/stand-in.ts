import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Answers like TallyPrime, written from its public documentation. Made-up names.
 * It has not been compared with a real Tally yet.
 */
const box = (inner: string) =>
  `<ENVELOPE><HEADER><VERSION>1</VERSION><STATUS>1</STATUS></HEADER><BODY><DESC><CMPINFO><COMPANY>0</COMPANY></CMPINFO></DESC><DATA><COLLECTION ISMSTDEPTYPE="Yes">${inner}</COLLECTION></DATA></BODY></ENVELOPE>`;

const item = (name: string, unit: string, stock: string, value: string) =>
  `<STOCKITEM NAME="${name}" RESERVEDNAME=""><PARENT TYPE="String">&#4; Primary</PARENT><BASEUNITS TYPE="String">${unit}</BASEUNITS><CLOSINGBALANCE TYPE="Quantity">${stock}</CLOSINGBALANCE><CLOSINGVALUE TYPE="Amount">${value}</CLOSINGVALUE><LANGUAGENAME.LIST><NAME.LIST TYPE="String"><NAME>${name}</NAME></NAME.LIST></LANGUAGENAME.LIST></STOCKITEM>`;

const customer = (name: string, phone: string, balance: string, more = '') =>
  `<LEDGER NAME="${name}" RESERVEDNAME=""><PARENT TYPE="String">Sundry Debtors</PARENT><CLOSINGBALANCE TYPE="Amount">${balance}</CLOSINGBALANCE><LEDGERMOBILE TYPE="String">${phone}</LEDGERMOBILE>${more}</LEDGER>`;

const bill = (name: string, ref: string, day: string, due: string, amount: string) =>
  `<BILLFIXED><BILLDATE>${day}</BILLDATE><BILLREF>${ref}</BILLREF><BILLPARTY>${name}</BILLPARTY></BILLFIXED><BILLCL>${amount}</BILLCL>${due && `<BILLDUE>${due}</BILLDUE>`}<BILLOVERDUE>12</BILLOVERDUE>`;

export const ANSWERS: Record<string, string> = {
  'Our Companies': box(
    '<COMPANY NAME="Trial Traders" RESERVEDNAME=""><NAME>Trial Traders</NAME></COMPANY>',
  ),
  'Our Items': box(
    item('Paper cup, 250 ml', 'pcs', ' 1,200 pcs', '-1800.00') +
      item('Foil roll 9&quot; &amp; box', 'Rol', ' 40.500 Rol = 4 box', '-4050.50') +
      item('Carry bag', 'box of 100 pcs', ' 2 box 5 pcs', '-250.00') +
      item('Sold too many', 'nos', '-5 nos', '10.00') +
      item('Never bought', 'kgs', '', ''),
  ),
  'Our Customers': box(
    customer(
      'Sample Bakery &amp; Sons',
      '+91 90000 00001',
      '-11800.50',
      '<PARTYGSTIN TYPE="String">32AAAAA0000A1Z5</PARTYGSTIN><BILLCREDITPERIOD TYPE="Due Date">30 Days</BILLCREDITPERIOD><ADDRESS.LIST TYPE="String"><ADDRESS>1 Sample Road</ADDRESS><ADDRESS>Calicut</ADDRESS></ADDRESS.LIST>',
    ) +
      customer('Sample Hotel', '', '-5000.00') +
      customer('Paid Early', '9000000003', '700.00'),
  ),
  'Bills Receivable': `<ENVELOPE>${
    bill('Sample Bakery &amp; Sons', 'INV/26/0101', '1-Nov-26', '1-Dec-26', '-10000.25') +
    bill('Sample Bakery &amp; Sons', 'INV/26/0140', '1-Dec-26', '31-Dec-26', '-1800.25') +
    bill('Sample Hotel', '0142', '2-Dec-2026', '', '-6000.00') +
    bill('Paid Early', 'ADV-1', '2-Dec-26', '2-Dec-26', '700.00')
  }</ENVELOPE>`,
};

export interface StandIn {
  url: string;
  asked: string[];
  /** The entries that were written into it. */
  entries: { id: string; xml: string }[];
  /** Can be changed while it runs. */
  answers: Record<string, string>;
  server: Server;
}

export async function standIn(from = ANSWERS, wide = false): Promise<StandIn> {
  const answers = { ...from };
  const asked: string[] = [];
  const entries: StandIn['entries'] = [];
  const server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => {
      const xml = Buffer.concat(parts).toString();
      asked.push(xml);
      const id = /<ID>([^<]*)<\/ID>/.exec(xml)?.[1] ?? '';
      const answer =
        written(xml, id, answers, entries) ??
        answers[id] ??
        '<RESPONSE>Unknown Request, cannot be processed</RESPONSE>';
      response.end(Buffer.from(answer, wide ? 'utf16le' : 'utf8'));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    asked,
    entries,
    answers,
    server,
  };
}

/** Takes a Stock Journal like Tally in Educational Mode, and finds it again. */
function written(
  xml: string,
  id: string,
  answers: Record<string, string>,
  entries: StandIn['entries'],
): string | undefined {
  const field = (tag: string) => new RegExp(`<${tag}>([^<]*)<`).exec(xml)?.[1] ?? '';
  if (id === 'Our Entries') {
    const mark = /CONTAINS "([^"]*)"/.exec(xml)?.[1] ?? '';
    const found = entries.flatMap((e, i) =>
      e.id === mark
        ? `<VOUCHER><VOUCHERNUMBER TYPE="String">${i + 1}</VOUCHERNUMBER><NARRATION TYPE="String">Trial of the connector, change ${e.id}</NARRATION></VOUCHER>`
        : [],
    );
    return box(found.join(''));
  }
  if (id !== 'Vouchers') return undefined;
  const counts = (created: number, exceptions: number, more = '') =>
    `<RESPONSE><CREATED>${created}</CREATED><ALTERED>0</ALTERED>${more}<ERRORS>0</ERRORS><EXCEPTIONS>${exceptions}</EXCEPTIONS></RESPONSE>`;
  if (!/(01|02|31)$/.test(field('DATE'))) return counts(0, 1);
  const name = field('STOCKITEMNAME');
  const old = answers['Our Items'] ?? '';
  const place = old.indexOf(`<STOCKITEM NAME="${name}"`);
  if (place < 0) return counts(0, 0, `<LINEERROR>Stock Item '${name}' does not exist!</LINEERROR>`);
  const by = Number.parseFloat(field('ACTUALQTY')) * (xml.includes('ENTRIESIN') ? 1 : -1);
  const changed = old
    .slice(place)
    .replace(
      /(<CLOSINGBALANCE[^>]*>) ?(-?[\d,.]+)/,
      (_, tag: string, n: string) => `${tag} ${Number(n.replaceAll(',', '')) + by}`,
    );
  answers['Our Items'] = old.slice(0, place) + changed;
  entries.push({ id: /REMOTEID="([^"]*)"/.exec(xml)?.[1] ?? '', xml });
  return counts(1, 0, '<LASTVCHID>7</LASTVCHID>');
}
