import { isIPv4 } from 'node:net';
import { z } from 'zod';
import type { Holds } from './read.js';

/** The file that an app gives out for one connection. It holds a key, so it is kept like a password. */
const connectionSchema = z.object({
  /** Shown in the window, such as "Our app, Calicut". */
  name: z.string().trim().min(1).max(100),
  /** The connector calls <url>/reading and <url>/problem. */
  url: z.url(),
  key: z.string().min(1).max(500),
});
export type Connection = z.output<typeof connectionSchema>;

export function readConnection(text: string): Connection {
  let connection: Connection;
  try {
    connection = connectionSchema.parse(JSON.parse(text));
  } catch (error) {
    throw new Error('This is not a connection file. Get one from the app you want to connect.', {
      cause: error,
    });
  }
  checkAddress(connection.url);
  return connection;
}

/** The key and the accounts must not cross the internet in the open. */
export function checkAddress(url: string): void {
  const { protocol, hostname } = new URL(url);
  const near =
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    (isIPv4(hostname) && /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(hostname));
  if (protocol !== 'https:' && !(protocol === 'http:' && near)) {
    throw new Error('The address of the app must start with https, except inside the office.');
  }
}

/** The app took the key back, so sending again can't help. */
export class KeyStopped extends Error {}

/** What an app receives. Amounts are text with two decimals, so none is rounded on the way. */
const toReading = ({ company, items, customers, bills }: Holds) => ({
  company,
  items: items.map((i) => ({ ...i, value: i.value.toFixed(2) })),
  customers: customers.map((c) => ({ ...c, balance: c.balance.toFixed(2) })),
  bills: bills.map((b) => ({ ...b, balance: b.balance.toFixed(2) })),
});

export const sendReading = (to: Connection, holds: Holds) => call(to, 'reading', toReading(holds));
export const sendProblem = (to: Connection, say: string) =>
  call(to, 'problem', { say: say.slice(0, 300) });

async function call({ url, key }: Connection, what: string, body: object): Promise<void> {
  const answer = await fetch(`${url.replace(/\/$/, '')}/${what}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify(body),
    // The key only goes to the address in the file.
    redirect: 'error',
    signal: AbortSignal.timeout(120_000),
  }).catch((error: unknown) => {
    throw new Error(`The app can't be reached at ${new URL(url).host}.`, { cause: error });
  });
  if (answer.ok) return;
  if (answer.status === 401) {
    throw new KeyStopped();
  }
  const told = (await answer.json().catch(() => null)) as { message?: unknown } | null;
  throw new Error(
    typeof told?.message === 'string'
      ? told.message
      : `The app could not take it (${answer.status}).`,
  );
}
