/**
 * Everything that the connector sends to Tally. All of it asks Tally to export. Nothing here can add or change
 * an entry, and a test checks that.
 */

const REQUEST = (type: 'Collection' | 'Data', id: string, company: string, inner = '') =>
  `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>${type}</TYPE><ID>${id}</ID></HEADER>` +
  `<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>` +
  (company ? `<SVCURRENTCOMPANY>${escape(company)}</SVCURRENTCOMPANY>` : '') +
  `</STATICVARIABLES>${inner}</DESC></BODY></ENVELOPE>`;

const list = (id: string, company: string, type: string, fetch: string[], more = '') =>
  REQUEST(
    'Collection',
    id,
    company,
    `<TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE>${more}` +
      `<FETCH>${fetch.join(', ')}</FETCH></COLLECTION></TDLMESSAGE></TDL>`,
  );

export const ASK = {
  companies: () => list('Our Companies', '', 'Company', ['Name']),
  items: (company: string) =>
    list('Our Items', company, 'StockItem', [
      'Name',
      'Parent',
      'BaseUnits',
      'ClosingBalance',
      'ClosingValue',
    ]),
  customers: (company: string) =>
    list(
      'Our Customers',
      company,
      'Ledger',
      [
        'Name',
        'Parent',
        'ClosingBalance',
        'LedgerContact',
        'LedgerMobile',
        'LedgerPhone',
        'PartyGSTIN',
        'BillCreditPeriod',
        'Address',
      ],
      '<CHILDOF>$$GroupSundryDebtors</CHILDOF><BELONGSTO>Yes</BELONGSTO>',
    ),
  /** The report "Bills Receivable" of Tally itself, so due dates are counted by Tally. */
  bills: (company: string) => REQUEST('Data', 'Bills Receivable', company),
};
export type Question = keyof typeof ASK;

/** Sends one question and gives back the text of the answer. */
export async function send(url: string, xml: string, waitSeconds = 120): Promise<string> {
  let answer: Response;
  let bytes: Uint8Array;
  try {
    answer = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'text/xml;charset=utf-8' },
      body: xml,
      signal: AbortSignal.timeout(waitSeconds * 1000),
    });
    bytes = new Uint8Array(await answer.arrayBuffer());
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error(
        `Tally did not answer within ${waitSeconds} seconds. Look for an open message in Tally, or a blocked port.`,
        { cause: error },
      );
    }
    throw new Error(
      `Nothing answers at ${url}. Check that Tally is open with a company, that its port is on, and that the address is right.`,
      { cause: error },
    );
  }
  if (!answer.ok) throw new Error(`Tally refused the question (${answer.status}).`);
  return decode(bytes);
}

/** Tally answers in UTF-8 or in UTF-16, depending on its version and settings. */
export function decode(bytes: Uint8Array): string {
  const [a, b] = bytes;
  const wide = (a === 0xff && b === 0xfe) || (a === 0x3c && b === 0);
  return new TextDecoder(wide ? 'utf-16le' : 'utf-8').decode(bytes);
}

export function escape(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}
