import type { Bridge } from '../bridge.js';
import type { State } from '../connector.js';

declare const connector: Bridge;

type Name = keyof State['counts'];
type Cell = string | number | null;
interface List {
  title: string;
  total: (state: State) => string;
  columns: string[];
  rows: (lists: Awaited<ReturnType<Bridge['lists']>>) => Cell[][];
}

/** More lines than this make the window slow. The Excel files hold all of them. */
const MOST_SHOWN = 500;

const amounts = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const moments = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const at = (moment: string) => moments.format(new Date(moment));
const day = (text: string) => text.split('-').toReversed().join('/');

const LISTS: Record<Name, List> = {
  items: {
    title: 'Items',
    total: (s) => `Stock worth ${amounts.format(s.totals.stock)}. Compare it with Stock Summary.`,
    columns: ['Name', 'Group', 'Stock', 'Value'],
    rows: ({ items }) => items.map((i) => [i.name, i.group, i.stockText || '0', i.value]),
  },
  customers: {
    title: 'Customers',
    total: (s) =>
      `They owe ${amounts.format(s.totals.owed)}. Compare it with the group Sundry Debtors.`,
    columns: ['Name', 'Phone', 'Credit days', 'Balance'],
    rows: ({ customers }) => customers.map((c) => [c.name, c.phone, `${c.creditDays}`, c.balance]),
  },
  bills: {
    title: 'Unpaid invoices',
    total: (s) =>
      `${amounts.format(s.totals.bills)} still to pay. Compare it with Bills Receivable.`,
    columns: ['Customer', 'Invoice', 'Date', 'Due', 'Still to pay'],
    rows: ({ bills }) =>
      bills
        .filter((b) => b.balance > 0)
        .map((b) => [b.customer, b.number, day(b.day), day(b.dueOn), b.balance]),
  },
};
const NAMES: Name[] = ['items', 'customers', 'bills'];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const make = (kind: string, text = '', className = '') => {
  const element = document.createElement(kind);
  // Only ever as text, because the names come from Tally.
  element.textContent = text;
  element.className = className;
  return element;
};

let chosen: Name = 'items';
let shownFor = '';

function tag(id: string, ok: boolean | null, good: string, bad: string, none: string): void {
  const element = $(id);
  element.textContent = ok === null ? none : ok ? good : bad;
  element.className = `tag ${ok === null ? '' : ok ? 'good' : 'bad'}`;
}

function show(state: State): void {
  const { tally, app, busy } = state;
  tag('tally-tag', tally.ok, 'Answers', 'With a problem', busy ? 'Looking' : 'Not read');
  $('tally-say').textContent = tally.ok
    ? `Company: ${tally.company}. Last read ${at(tally.readAt ?? '')}. It reads again by itself.`
    : tally.problem || `Looking for Tally at ${tally.address}`;
  $('help').hidden = tally.ok === true;
  $('company-line').hidden = tally.open.length < 2;
  $('company').replaceChildren(
    ...['', ...tally.open].map((name) => {
      const option = make('option', name || 'Choose') as HTMLOptionElement;
      option.value = name;
      option.disabled = !name;
      option.selected = name === tally.company;
      return option;
    }),
  );
  if (document.activeElement !== $('address')) $<HTMLInputElement>('address').value = tally.address;
  const read = $<HTMLButtonElement>('read');
  read.disabled = busy;
  read.textContent = busy ? 'Reading' : 'Read Tally now';

  tag('app-tag', app ? app.ok : null, 'Connected', 'With a problem', app ? 'Waiting' : 'None');
  $('app-say').textContent = !app
    ? 'Get a connection file from your app and choose it here. Without an app you can still look at the lists below.'
    : `${app.name} (${app.host}). ${app.problem} ${app.sentAt ? `Last sent ${at(app.sentAt)}. It sends again when something changes.` : 'Nothing sent yet.'}`;
  $('connect').textContent = app ? 'Choose another file' : 'Choose the connection file';
  $('disconnect').hidden = !app;

  $<HTMLButtonElement>('save').disabled = !tally.readAt;
  $('tabs').replaceChildren(
    ...NAMES.map((name) => {
      const tab = make('button', `${LISTS[name].title} (${state.counts[name]})`);
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(name === chosen));
      tab.addEventListener('click', () => {
        chosen = name;
        show(state);
      });
      return tab;
    }),
  );
  $('total').textContent = tally.readAt ? LISTS[chosen].total(state) : 'Nothing was read yet.';
  void showRows(`${tally.change} ${tally.address} ${chosen}`);
}

async function showRows(wanted: string): Promise<void> {
  if (wanted === shownFor) return;
  shownFor = wanted;
  const { columns, rows } = LISTS[chosen];
  const all = rows(await connector.lists());
  if (wanted !== shownFor) return;
  const line = (cells: Cell[], kind: string) => {
    const row = make('tr');
    row.append(
      ...cells.map((cell, i) =>
        make(
          kind,
          typeof cell === 'number' ? amounts.format(cell) : (cell ?? ''),
          i === columns.length - 1 ? 'number' : '',
        ),
      ),
    );
    return row;
  };
  $('titles').replaceChildren(line(columns, 'th'));
  $('rows').replaceChildren(...all.slice(0, MOST_SHOWN).map((cells) => line(cells, 'td')));
  if (all.length > MOST_SHOWN) {
    const more = `The first ${MOST_SHOWN} of ${all.length}. Save as Excel to see all.`;
    $('rows').append(line([more], 'td'));
  }
}

/** Shows what went wrong, until the next press. */
async function attempt(work: Promise<string>): Promise<void> {
  const problem = await work;
  $('problem').textContent = problem;
  $('problem').hidden = !problem;
}

$('read').addEventListener('click', () => void connector.read());
$('connect').addEventListener('click', () => void attempt(connector.openConnection()));
$('disconnect').addEventListener('click', () => void attempt(connector.disconnect()));
$('save').addEventListener('click', () => void attempt(connector.save()));
$('company').addEventListener('change', (event) => {
  void attempt(connector.setCompany((event.target as HTMLSelectElement).value));
});
$('address-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void attempt(connector.setTally($<HTMLInputElement>('address').value));
});
$('itself').addEventListener('change', (event) => {
  void connector.setStartsItself((event.target as HTMLInputElement).checked);
});

if (connector.isTrial) void startTrial();

async function startTrial(): Promise<void> {
  document.title = 'Connector for Tally, writing trial';
  $('app').hidden = true;
  $('trial').hidden = false;
  const today = new Date();
  // The 2nd of this month, or the 1st on the first day. Educational Mode takes both.
  const first = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  $<HTMLInputElement>('trial-day').value = `${first}-0${Math.min(today.getDate(), 2)}`;
  const showChanges = async () => {
    const changes = await connector.changes();
    $('trial-changes').replaceChildren(
      ...changes.toReversed().map((c) => {
        const line = make('li');
        const by = Math.round((c.after - c.before) * 1000) / 1000;
        const what = `${c.item}: ${c.before} to ${c.after} ${c.unit} (${by > 0 ? '+' : ''}${by}), ${day(c.day)}.`;
        const button = make('button', c.state === 'ready' ? 'Write it to Tally' : 'Send it again');
        button.addEventListener('click', () => {
          (button as HTMLButtonElement).disabled = true;
          void attempt(connector.writeChange(c.id)).then(showChanges);
        });
        const state = {
          ready: 'Not written yet.',
          sending: 'It is not known whether Tally took it. Send it again to find out.',
          refused: c.say,
          written: c.say || 'Written.',
        }[c.state];
        line.append(make('b', what), make('span', ` ${state} `), button);
        return line;
      }),
    );
  };
  $('trial-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const typed = $<HTMLInputElement>('trial-after').value.replaceAll(',', '').trim();
    const wish = {
      company: $<HTMLInputElement>('trial-company').value.trim(),
      item: $<HTMLSelectElement>('trial-item').value,
      after: typed ? Number(typed) : Number.NaN,
      day: $<HTMLInputElement>('trial-day').value,
    };
    void attempt(connector.prepareChange(wish)).then(showChanges);
  });
  let known = '';
  const showItems = async () => {
    const names = (await connector.lists()).items.map((i) => i.name);
    // Only when the items changed, so that a choice is not lost every minute.
    if (names.join('\n') === known) return;
    known = names.join('\n');
    $('trial-item').replaceChildren(...names.map((name) => make('option', name)));
  };
  connector.onState(() => void showItems());
  await showItems();
  await showChanges();
}

connector.onState(show);
void connector.state().then(show);
void connector.startsItself().then((on) => {
  $('itself-line').hidden = on === null;
  $<HTMLInputElement>('itself').checked = on === true;
});
