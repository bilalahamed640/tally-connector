import type { State } from './connector.js';
import type { Change } from './write.js';
import type { Bill, Customer, Item } from './read.js';

/** All that the window can ask for. It has no other way to the computer. */
export interface Bridge {
  state(): Promise<State>;
  onState(show: (state: State) => void): void;
  lists(): Promise<{ items: Item[]; customers: Customer[]; bills: Bill[] }>;
  read(): Promise<void>;
  /** The answer of the others is a problem in words, or nothing. */
  setTally(address: string): Promise<string>;
  setCompany(company: string): Promise<string>;
  openConnection(): Promise<string>;
  disconnect(): Promise<string>;
  save(): Promise<string>;
  startsItself(): Promise<boolean | null>;
  setStartsItself(on: boolean): Promise<void>;
  /** Only in the trial program. The others say what went wrong in words, or give the change. */
  isTrial: boolean;
  changes(): Promise<Change[]>;
  prepareChange(wish: Pick<Change, 'company' | 'item' | 'after' | 'day'>): Promise<string>;
  writeChange(id: string): Promise<string>;
}
