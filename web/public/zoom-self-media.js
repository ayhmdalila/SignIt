// Only report microphone state when Zoom identifies a connected computer-audio user.
export function selfMedia(value) {
  const person = value?.result?.user || value?.result || value?.user || value;
  if (!Number.isSafeInteger(person?.userId) || person.userId <= 0) return null;
  return { id: person.userId, audio: typeof person.audio === 'string' ? person.audio : '',
    muted: typeof person.muted === 'boolean' ? person.muted : null,
    video: typeof person.video === 'boolean' ? person.video : null };
}
export function canToggleMic(media) {
  return media?.audio === 'computer' && typeof media.muted === 'boolean';
}
