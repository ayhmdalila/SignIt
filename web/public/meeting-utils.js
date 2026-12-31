// Zoom meeting links may contain an opaque password. Preserve it for the SDK.
export function parseMeeting(value) {
  const input = String(value || '').trim();
  if (/^[\d\s-]+$/.test(input)) {
    const meetingNumber = input.replace(/[\s-]/g, '');
    return /^\d{9,11}$/.test(meetingNumber) ? { meetingNumber, password: '' } : null;
  }
  try {
    const url = new URL(input);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/(^|\.)zoom\.(us|com)$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/(?:j|wc\/join)\/(\d{9,11})\/?$/);
    if (!match) return null;
    const passwords = url.search.slice(1).split('&').filter(pair => pair.startsWith('pwd='));
    if (passwords.length > 1 || (passwords[0]?.length || 0) > 516) return null;
    // Invitation passwords are opaque. Decode URL escapes once without turning
    // literal plus signs into spaces as form decoding would.
    const password = passwords.length ? decodeURIComponent(passwords[0].slice(4)) : '';
    return { meetingNumber: match[1], password };
  } catch { return null; }
}

export function meetingPassword(linkPassword, manualPassword = '') {
  return manualPassword || linkPassword || '';
}

export function meetingName(value, profileName = '') {
  return (String(value || '').trim() || String(profileName || '').trim() || 'Guest').slice(0, 60);
}
