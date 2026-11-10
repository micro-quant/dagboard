type LocalStorageValue<T> = {
  value: T;
  timestamp: number;
};

export function localStorageGetItem<T>(
  key: string
): LocalStorageValue<T> | null {
  const item = localStorage.getItem(key);
  if (item === null) {
    return null;
  }
  const storageValue = JSON.parse(item) as LocalStorageValue<T>;
  // maybe use an expiration time
  // const now = new Date().getTime();
  // if (now - timestamp > 1000 * 60 * 60 * 24) {
  //   localStorage.removeItem(key);
  //   return null;
  // }
  return storageValue;
}

/**
 * Keeps `value` at `key`, as a copy that a later read can start from. A write the browser refuses,
 * as it does once the site's storage is full, keeps nothing and doesn't throw, since the copy is
 * only a cache: what it copies is kept elsewhere.
 */
export function localStorageSetItem<T>(key: string, value: T) {
  const storageValue: LocalStorageValue<T> = {
    value,
    timestamp: new Date().getTime(),
  };
  try {
    localStorage.setItem(key, JSON.stringify(storageValue));
  } catch {
    // Not kept, and no older copy left to start from: the next load reads it from where it's kept
    try {
      localStorage.removeItem(key);
    } catch {
      // A storage the browser blocks holds no copy
    }
  }
}
