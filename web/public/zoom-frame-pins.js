import { pinnedIds } from './zoom-participants.js';
import { replacePins, validPinList, samePins } from './zoom-pins.js';

function operatePin(sdk, operate, userId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Pin request timed out.')), 4000);
    const done = fn => value => { clearTimeout(timer); fn(value); };
    try { sdk.operatePin({ operate, userId, success: done(resolve), error: done(reject) }); }
    catch (error) { clearTimeout(timer); reject(error); }
  });
}
function readPins(sdk) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Pin list timed out.')), 4000);
    const accept = result => {
      const list = Array.isArray(result) ? result : result?.pinList || result?.result;
      if (Array.isArray(list)) { clearTimeout(timer); resolve(pinnedIds(list)); }
    };
    const fail = error => { clearTimeout(timer); reject(error); };
    try {
      const result = sdk.getPinList({ success: accept, error: fail });
      if (Array.isArray(result)) accept(result);
      else if (result?.then) result.then(accept, fail);
    } catch (error) { fail(error); }
  });
}

export async function applyFramePins(sdk, ids) {
  if (!validPinList(ids)) throw new Error('Invalid gallery selection.');
  let active = await readPins(sdk);
  await replacePins(active, ids, async () => {
    active = await readPins(sdk);
    for (const id of [...active]) { await operatePin(sdk, 'remove', id); active = active.filter(pin => pin !== id); }
  }, async id => {
    await operatePin(sdk, 'add', id); active.push(id);
    if (!samePins(await readPins(sdk), active)) throw new Error('Zoom replaced a pin.');
  });
  return await readPins(sdk);
}
