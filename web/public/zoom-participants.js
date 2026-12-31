// Keep only the meeting state needed for the local audience picker.
export function meetingParticipants(value, selfId) {
  if (!Array.isArray(value)) return [];
  const seen = new Set(), people = [];
  for (const person of value) {
    const id = person?.userId;
    if (!Number.isSafeInteger(id) || id <= 0 || id === selfId || seen.has(id)) continue;
    const name = typeof person.userName === 'string' ? person.userName : person.displayName;
    if (typeof name !== 'string' || !name.trim()) continue;
    seen.add(id);
    people.push({ id, name: name.trim().slice(0, 60), video: person.video === true || person.bVideoOn === true,
      muted: person.muted === true });
  }
  return people;
}

export function chatText(data) {
  if (!data || typeof data !== 'object') return null;
  const content = data.message ?? (typeof data.content === 'object' && !Array.isArray(data.content)
    ? data.content?.text : data.content);
  const text = Array.isArray(content) ? content.filter(part => typeof part === 'string').join('\n') : content;
  if (typeof text !== 'string' || !text.trim()) return null;
  const sender = data.sender?.name || (typeof data.sender === 'string' ? data.sender : '') || data.senderDisplayName || data.userName;
  const receiver = data.receiver?.name || (typeof data.receiver === 'string' ? data.receiver : '') || data.receiverDisplayName;
  // Unknown audience shapes stay concealed until the user opens the message.
  const isPublic = data.isChatToAll === true || (data.isChatToAll !== false && data.receiver?.userId === 0 &&
    typeof receiver === 'string' && /^everyone$/i.test(receiver.trim())) ||
    (data.isChatToAll !== false && data.content?.chatType === 'groupchat' &&
      typeof receiver === 'string' && /^everyone$/i.test(receiver.trim()) && !data.receiverId);
  return { text: text.slice(0, 2000), sender: typeof sender === 'string' ? sender.slice(0, 60) : 'Participant',
    receiver: typeof receiver === 'string' ? receiver.slice(0, 60) : (isPublic ? 'Everyone' : 'Unknown audience'), isPublic };
}

export function pinnedIds(value) {
  return Array.isArray(value) ? [...new Set(value.filter(id => Number.isSafeInteger(id) && id > 0))].slice(0, 4) : [];
}

// Pages keep pinned participants visible while browsing the remaining cameras.
export function participantPage(people, pins, page) {
  const pinned = people.filter(person => pins.includes(person.id)).slice(0, 4);
  const rest = people.filter(person => person.video && !pins.includes(person.id));
  const slots = Math.max(0, 4 - pinned.length);
  const count = slots ? Math.max(1, Math.ceil(rest.length / slots)) : 1;
  const index = Math.max(0, Math.min(Number.isInteger(page) ? page : 0, count - 1));
  return { people: [...pinned, ...rest.slice(index * slots, (index + 1) * slots)], index, count };
}
