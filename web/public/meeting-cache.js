import { parseMeeting, meetingName } from './meeting-utils.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('signit-meetings', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('vault');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function access(key, value, remove = false) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('vault', value !== undefined || remove ? 'readwrite' : 'readonly');
    const store = tx.objectStore('vault');
    const req = remove ? store.delete(key) : value !== undefined ? store.put(value, key) : store.get(key);
    tx.oncomplete = () => { db.close(); resolve(req.result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
async function encryptionKey() {
  let key = await access('key');
  if (!key) {
    key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await access('key', key);
  }
  return key;
}
function valid(value) {
  return value && /^\d{9,11}$/.test(value.meetingNumber || '') && typeof value.password === 'string' &&
    value.password.length <= 256 ? { meetingNumber: value.meetingNumber, password: value.password,
      name: meetingName(value.name) } : null;
}
async function seal(value, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value)));
  return { iv, ciphertext };
}
async function unseal(record, key) {
  const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, key, record.ciphertext);
  return valid(JSON.parse(dec.decode(bytes)));
}
export async function saveMeeting(value) {
  const meeting = valid(value);
  if (!meeting) throw new Error('Invalid meeting.');
  await access('last', await seal(meeting, await encryptionKey()));
}
export async function loadMeeting() {
  const record = await access('last');
  const key = await access('key');
  return record && key ? unseal(record, key) : null;
}
export async function forgetMeeting() {
  await access('last', undefined, true);
  await access('key', undefined, true);
}
async function backupKey(password, salt) {
  if (password.length < 12) throw new Error('Use a backup password with at least 12 characters.');
  const material = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 300000, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
const encode = bytes => btoa(Array.from(new Uint8Array(bytes), x => String.fromCharCode(x)).join(''));
const decode = value => Uint8Array.from(atob(value), x => x.charCodeAt(0));
export async function exportMeeting(password) {
  const meeting = await loadMeeting();
  if (!meeting) throw new Error('No saved meeting.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const record = await seal(meeting, await backupKey(password, salt));
  return JSON.stringify({ version: 1, salt: encode(salt), iv: encode(record.iv), ciphertext: encode(record.ciphertext) });
}
export async function importMeeting(contents, password) {
  if (contents.length > 8192) throw new Error('Invalid backup.');
  const record = JSON.parse(contents);
  if (record.version !== 1) throw new Error('Unsupported backup.');
  const meeting = await unseal({ iv: decode(record.iv), ciphertext: decode(record.ciphertext) },
    await backupKey(password, decode(record.salt)));
  if (!meeting) throw new Error('Invalid meeting backup.');
  await saveMeeting(meeting);
  return meeting;
}
