import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { START, type Settings } from './connector.js';

/** Hides the key with the login of this Windows user. */
export interface Lock {
  close: (text: string) => string;
  open: (text: string) => string;
}

export function loadSettings(path: string, lock: Lock): Settings {
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8')) as Settings;
    const { connection } = saved;
    return {
      tally: saved.tally || START.tally,
      company: saved.company || '',
      connection: connection && { ...connection, key: lock.open(connection.key) },
    };
  } catch {
    // The first start, or a file from another computer, whose key can't be opened here.
    return START;
  }
}

export function saveSettings(path: string, settings: Settings, lock: Lock): void {
  const { connection } = settings;
  const text = JSON.stringify({
    ...settings,
    connection: connection && { ...connection, key: lock.close(connection.key) },
  });
  mkdirSync(dirname(path), { recursive: true });
  // First beside it, so that a power cut can't leave half a file.
  writeFileSync(`${path}.new`, text, { mode: 0o600 });
  renameSync(`${path}.new`, path);
}
