import { ASK, send, type Question } from './ask.js';
import {
  readBills,
  readCompanies,
  readCustomers,
  readItems,
  type Bill,
  type Customer,
  type Holds,
  type Item,
} from './read.js';
import { KeyStopped, sendProblem, sendReading, type Connection } from './send.js';

const MINUTE = 60_000;
/** The app hears from the connector at least this often, also when nothing changed. */
const EVERY = 15 * MINUTE;

/** A minute, and longer when Tally is slow, so that reading takes a twentieth of its time at most. */
export const pauseAfter = (took: number) => Math.min(Math.max(MINUTE, took * 20), EVERY);

export interface Settings {
  tally: string;
  /** Empty while the only open company is taken. */
  company: string;
  connection: Connection | null;
}
export const START: Settings = { tally: 'http://localhost:9000', company: '', connection: null };

/** Everything the window shows. The key is never in it. */
export interface State {
  busy: boolean;
  tally: {
    address: string;
    ok: boolean | null;
    problem: string;
    open: string[];
    company: string;
    readAt: string | null;
    /** Goes up when the lists are not the same as before. */
    change: number;
  };
  counts: { items: number; customers: number; bills: number };
  totals: { stock: number; owed: number; bills: number };
  app: {
    name: string;
    host: string;
    ok: boolean | null;
    problem: string;
    sentAt: string | null;
  } | null;
}

/** Added in the smallest coin, so that no fractions get lost. */
const total = (amounts: number[]) =>
  amounts.reduce((sum, amount) => sum + Math.round(amount * 100), 0) / 100;
const words = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Reads Tally and sends to the app, again and again. It only makes calls and never waits for one,
 * so nothing on this computer is opened to others.
 */
export class Connector {
  private holds: Holds | null = null;
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | null = null;
  private took = 0;
  /** The lists as they are now, and as the app has them. */
  private text = '';
  private sent = { text: '', at: 0 };
  private answers = new Map<Question, string>();
  private readonly tally: State['tally'];
  private app: State['app'] = null;

  constructor(
    private settings: Settings,
    private readonly save: (settings: Settings) => void,
    private readonly show: (state: State) => void,
  ) {
    this.tally = {
      address: settings.tally,
      ok: null,
      problem: '',
      open: [],
      company: settings.company,
      readAt: null,
      change: 0,
    };
    this.app = appOf(settings.connection);
  }

  get state(): State {
    const { items = [], customers = [], bills = [] } = this.holds ?? {};
    const unpaid = bills.filter((b) => b.balance > 0);
    return {
      busy: this.running !== null,
      tally: { ...this.tally },
      counts: { items: items.length, customers: customers.length, bills: unpaid.length },
      totals: {
        stock: total(items.map((i) => i.value)),
        owed: total(customers.map((c) => c.balance)),
        bills: total(unpaid.map((b) => b.balance)),
      },
      app: this.app && { ...this.app },
    };
  }

  get lists(): { items: Item[]; customers: Customer[]; bills: Bill[] } {
    return this.holds ?? { items: [], customers: [], bills: [] };
  }

  /** What Tally answered last, word for word, to look up something that was read wrongly. */
  get raw(): [Question, string][] {
    return [...this.answers];
  }

  /** Reads and sends now. Pressing twice does not ask Tally twice. */
  now(): Promise<void> {
    clearTimeout(this.timer);
    this.running ??= this.round().finally(() => {
      this.running = null;
      this.timer = setTimeout(() => void this.now(), pauseAfter(this.took));
      this.show(this.state);
    });
    this.show(this.state);
    return this.running;
  }

  stop(): void {
    clearTimeout(this.timer);
  }

  /** Another address or company. What was read before belongs to the old one, so it goes. */
  async change(change: Partial<Pick<Settings, 'tally' | 'company'>>): Promise<void> {
    await this.running;
    this.keep(change);
    this.holds = null;
    this.answers.clear();
    Object.assign(this.tally, {
      address: this.settings.tally,
      company: this.settings.company,
      ok: null,
      problem: '',
      readAt: null,
    });
    await this.now();
  }

  async connect(connection: Connection | null): Promise<void> {
    await this.running;
    this.keep({ connection });
    this.app = appOf(connection);
    this.sent = { text: '', at: 0 };
    await this.now();
  }

  private keep(change: Partial<Settings>): void {
    this.settings = { ...this.settings, ...change };
    this.save(this.settings);
  }

  private async round(): Promise<void> {
    const { connection } = this.settings;
    const start = Date.now();
    try {
      this.holds = await this.read();
      const text = JSON.stringify(this.holds);
      if (text !== this.text) this.tally.change++;
      this.text = text;
      Object.assign(this.tally, {
        ok: true,
        problem: '',
        company: this.holds.company,
        readAt: new Date().toISOString(),
      });
    } catch (error) {
      Object.assign(this.tally, { ok: false, problem: words(error) });
    }
    this.took = Date.now() - start;
    this.show(this.state);
    if (!connection || !this.app || this.app.problem === STOPPED) return;
    try {
      if (this.tally.ok && this.holds) {
        const old = Date.now() - this.sent.at >= EVERY;
        if (this.app.ok && this.text === this.sent.text && !old) return;
        await sendReading(connection, this.holds);
        this.sent = { text: this.text, at: Date.now() };
        this.app.sentAt = new Date().toISOString();
      } else {
        await sendProblem(connection, this.tally.problem);
        // So that the app hears it when Tally is back, also without a change.
        this.sent.at = 0;
      }
      Object.assign(this.app, { ok: true, problem: '' });
    } catch (error) {
      const problem = error instanceof KeyStopped ? STOPPED : words(error);
      Object.assign(this.app, { ok: false, problem });
    }
  }

  /** One question after the other, because Tally answers one at a time. */
  private async read(): Promise<Holds> {
    const { tally } = this.settings;
    const ask = async (question: Question, company = '') => {
      const answer = await send(tally, ASK[question](company));
      this.answers.set(question, answer);
      return answer;
    };
    const open = readCompanies(await ask('companies'));
    this.tally.open = open;
    if (!open.length) throw new Error('Tally answers, but no company is open in it.');
    const company = this.settings.company || (open.length === 1 ? open[0] : '');
    if (!company) throw new Error('More than one company is open in Tally. Choose one.');
    if (!open.includes(company)) throw new Error(`The company "${company}" is not open in Tally.`);
    return {
      company,
      items: readItems(await ask('items', company)),
      customers: readCustomers(await ask('customers', company)),
      bills: readBills(await ask('bills', company)),
    };
  }
}

const STOPPED = 'The app does not accept this connection any more. Get a new file there.';

const appOf = (connection: Connection | null): State['app'] =>
  connection && {
    name: connection.name,
    host: new URL(connection.url).host,
    ok: null,
    problem: '',
    sentAt: null,
  };
