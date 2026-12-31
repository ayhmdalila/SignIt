export function validPinList(value) {
  return Array.isArray(value) && value.length <= 4 &&
    value.every(id => Number.isSafeInteger(id) && id > 0) && new Set(value).size === value.length;
}
export function samePins(a, b) {
  return a.length === b.length && a.every(id => b.includes(id));
}

// Restore the previous view when Zoom rejects a requested gallery page.
export async function replacePins(current, desired, clear, add) {
  if (!validPinList(current) || !validPinList(desired)) throw new Error('Invalid gallery selection.');
  if (samePins(current, desired)) return;
  const apply = async ids => { await clear(); for (const id of ids) await add(id); };
  try { await apply(desired); }
  catch {
    try { await apply(current); } catch { /* Zoom may no longer permit the old pins. */ }
    throw new Error('Zoom could not show this gallery page. Multiple pins may require host permission.');
  }
}
