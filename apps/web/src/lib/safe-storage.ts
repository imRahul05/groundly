/** localStorage that never throws: private mode, blocked storage and quota errors all read as "nothing saved". */

export function readStoredFlag(key: string): boolean | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? null : value === '1';
  } catch {
    return null;
  }
}

export function writeStoredFlag(key: string, value: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // The choice then lasts only until the page is closed.
  }
}
