const STORAGE_KEY = 'signit.preferences.v1';
const ROTATIONS = [0, 90, 180, 270];
const TEXT_SIZES = ['small', 'medium', 'large', 'xlarge'];
const THEMES = ['system', 'light', 'dark'];
const LANGUAGES = ['en-US', 'en-GB', 'en-CA', 'en-AU'];
const USAGE_FIELDS = ['recognitionSeconds', 'reportedRecognitionSeconds', 'estimatedRecognitionSeconds', 'unreportedSessions', 'detectionSeconds', 'teamsSeconds', 'messages', 'teamsMessages'];
const DEBUG_EVENTS = new Set([
  'session-start', 'session-stop', 'connected', 'disconnected', 'phrase-received',
  'detection', 'teams-connected', 'teams-disconnected', 'error',
]);

const number = value => typeof value === 'number' && Number.isFinite(value)
  ? Math.min(1e9, Math.max(0, value)) : 0;
const choice = (value, choices, fallback) => choices.includes(value) ? value : fallback;

// Copy only known fields. Unexpected storage values can never become UI content or saved data.
export function normalizePreferences(value = {}) {
  const source = value && typeof value === 'object' ? value : {};
  const profile = source.profile && typeof source.profile === 'object' ? source.profile : {};
  const usage = source.usage && typeof source.usage === 'object' ? source.usage : {};
  const outputs = source.outputs && typeof source.outputs === 'object' ? source.outputs : {};
  return {
    theme: choice(source.theme, THEMES, 'system'),
    textSize: choice(source.textSize, TEXT_SIZES, 'medium'),
    rotation: choice(source.rotation, ROTATIONS, 0),
    debug: source.debug === true,
    outputs: Object.fromEntries(['camera', 'speech', 'chat'].map(key => [key, source.debug !== true || outputs[key] !== false])),
    profile: {
      name: typeof profile.name === 'string' ? profile.name.slice(0, 60) : '',
      language: choice(profile.language, LANGUAGES, 'en-US'),
    },
    usage: Object.fromEntries(USAGE_FIELDS.map(key => [key, number(usage[key])])),
    credits: number(source.credits),
  };
}

export function initPreferences({ onChange = () => {} } = {}) {
  let state = normalizePreferences();
  let storageAvailable = true;
  let storage;
  let dialog;
  let opener;
  let currentPage;
  let resetPending = false;
  const events = [];

  try {
    storage = window.localStorage;
    const saved = storage.getItem(STORAGE_KEY);
    if (saved) {
      try { state = normalizePreferences(JSON.parse(saved)); } catch { /* Ignore corrupt data. */ }
    }
  } catch { storageAvailable = false; }

  const get = () => normalizePreferences(state);
  function apply() {
    const root = document.documentElement;
    root.dataset.theme = state.theme;
    root.dataset.prefsRotation = String(state.rotation);
    root.dataset.prefsTextSize = state.textSize;
  }
  function publish(reason) {
    apply();
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(state)); }
    catch { storageAvailable = false; }
    onChange(get(), reason);
  }
  function record(delta = {}) {
    for (const key of USAGE_FIELDS) {
      if (typeof delta?.[key] === 'number' && Number.isFinite(delta[key]) && delta[key] > 0) {
        state.usage[key] = number(state.usage[key] + delta[key]);
      }
    }
    publish('usage');
    if (dialog && currentPage === 'usage') renderUsage();
    return get();
  }
  function debug(event) {
    if (!state.debug || !DEBUG_EVENTS.has(event)) return;
    events.push({ time: new Date().toLocaleTimeString(), event });
    if (events.length > 50) events.shift();
    if (dialog && currentPage === 'settings') renderEvents();
  }
  function ensureDialog() {
    if (dialog) return;
    dialog = document.createElement('dialog');
    dialog.className = 'prefs-dialog';
    dialog.setAttribute('aria-labelledby', 'prefs-title');
    dialog.innerHTML = `
      <div class="prefs-head"><h2 id="prefs-title" tabindex="-1"></h2>
        <button type="button" class="quiet prefs-close" aria-label="Close dialog">Close</button></div>
      <p class="prefs-storage" role="status" hidden></p>
      <section data-prefs-page="settings" hidden>
        <p>Changes are saved on this browser when local storage is available.</p>
        <fieldset><legend>Display</legend>
          <label>Theme <select name="theme"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
          <label>Text size <select name="textSize"><option value="small">Small</option><option value="medium">Medium</option><option value="large">Large</option><option value="xlarge">Extra large</option></select></label>
          <label>Camera rotation <select name="rotation"><option value="0">0°</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></label>
        </fieldset>
        <fieldset><legend>Local profile</legend>
          <label>Display name <input name="name" type="text" maxlength="60" autocomplete="off" placeholder="Optional"></label>
          <label>English voice locale <select name="language"><option value="en-US">United States</option><option value="en-GB">United Kingdom</option><option value="en-CA">Canada</option><option value="en-AU">Australia</option></select></label>
        </fieldset>
        <fieldset><legend>Diagnostics</legend>
          <label class="prefs-check"><input name="debug" type="checkbox"> Enable debug output</label>
          <div class="prefs-debug" hidden><p>Only event names and times appear here. This output stays in memory.</p>
            <fieldset><legend>SignIt outputs</legend>
              <label class="prefs-check"><input name="output-camera" type="checkbox"> Signing camera and IRIS</label>
              <label class="prefs-check"><input name="output-speech" type="checkbox"> Speech</label>
              <label class="prefs-check"><input name="output-chat" type="checkbox"> Chat sending</label>
              <p>Zoom’s own camera and chat controls remain available in its meeting view.</p>
            </fieldset>
            <pre tabindex="0" aria-label="Debug output"></pre>
            <div class="prefs-actions"><button type="button" class="quiet" data-action="copy-debug">Copy output</button><button type="button" class="quiet" data-action="clear-debug">Clear output</button></div>
            <p class="prefs-feedback" role="status"></p>
          </div>
        </fieldset>
        <fieldset><legend>Privacy and reset</legend>
          <p>SignIt stores preferences and usage counters locally. Video and transcript text are never saved here. Live services may have their own retention policies.</p>
          <button type="button" class="quiet" data-action="reset">Reset local data</button>
          <div class="prefs-confirm" hidden><p>Reset all preferences, profile, usage and demo credits on this browser?</p>
            <div class="prefs-actions"><button type="button" data-action="confirm-reset">Confirm reset</button><button type="button" class="quiet" data-action="cancel-reset">Cancel</button></div>
          </div>
        </fieldset>
      </section>
      <section data-prefs-page="usage" hidden>
        <p>These counters are stored on this browser. When IRIS sends no usage report, SignIt estimates recognition from connection time. Reports may be incomplete after a disconnect.</p>
        <dl class="prefs-usage"></dl>
        <fieldset><legend>Illustrative credits</legend>
          <p class="prefs-balance"></p>
          <p>Demo credits are for display only. Top-ups are free, no payment is collected, and credits do not enable recognition.</p>
          <p class="prefs-estimates"></p>
          <button type="button" class="quiet" data-action="top-up">Add 10 demo credits</button>
          <p class="prefs-feedback" role="status"></p>
        </fieldset>
      </section>`;
    document.body.append(dialog);
    dialog.querySelector('.prefs-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      resetPending = false;
      opener?.focus?.();
    });
    dialog.addEventListener('change', event => {
      const field = event.target;
      if (field.name === 'theme') state.theme = choice(field.value, THEMES, 'system');
      else if (field.name === 'textSize') state.textSize = choice(field.value, TEXT_SIZES, 'medium');
      else if (field.name === 'rotation') state.rotation = choice(Number(field.value), ROTATIONS, 0);
      else if (field.name === 'language') state.profile.language = choice(field.value, LANGUAGES, 'en-US');
      else if (field.name === 'debug') {
        state.debug = field.checked;
        if (!state.debug) { events.length = 0; state.outputs = { camera: true, speech: true, chat: true }; }
        renderSettings();
      } else if (state.debug && ['output-camera', 'output-speech', 'output-chat'].includes(field.name)) {
        state.outputs[field.name.slice(7)] = field.checked;
      } else return;
      publish('settings');
      renderStorage();
    });
    dialog.querySelector('[name="name"]').addEventListener('input', event => {
      state.profile.name = event.target.value.slice(0, 60);
      publish('settings');
      renderStorage();
    });
    dialog.addEventListener('click', async event => {
      const action = event.target.closest('[data-action]')?.dataset.action;
      if (!action) return;
      if (action === 'reset' || action === 'cancel-reset') {
        resetPending = action === 'reset';
        dialog.querySelector('.prefs-confirm').hidden = !resetPending;
      } else if (action === 'confirm-reset' && resetPending) {
        state = normalizePreferences();
        events.length = 0;
        resetPending = false;
        publish('reset');
        renderSettings();
      } else if (action === 'top-up') {
        state.credits = number(state.credits + 10);
        publish('credits');
        renderUsage();
        dialog.querySelector('[data-prefs-page="usage"] .prefs-feedback').textContent = 'Demo credits added. No payment was made.';
      } else if (action === 'clear-debug') {
        events.length = 0;
        renderEvents();
      } else if (action === 'copy-debug') {
        const feedback = dialog.querySelector('.prefs-debug .prefs-feedback');
        try {
          await navigator.clipboard.writeText(dialog.querySelector('.prefs-debug pre').textContent);
          feedback.textContent = 'Debug output copied.';
        } catch { feedback.textContent = 'Copy unavailable. Select the output to copy it manually.'; }
      }
    });
  }
  function renderStorage() {
    if (!dialog) return;
    const note = dialog.querySelector('.prefs-storage');
    note.hidden = storageAvailable;
    note.textContent = storageAvailable ? '' : 'Local storage is unavailable. Changes last only until this page is closed.';
  }
  function renderEvents() {
    if (!dialog) return;
    dialog.querySelector('.prefs-debug').hidden = !state.debug;
    dialog.querySelector('.prefs-debug pre').textContent = events.length
      ? events.map(item => `${item.time}  ${item.event}`).join('\n') : 'No events recorded.';
  }
  function renderSettings() {
    const values = { theme: state.theme, textSize: state.textSize, rotation: String(state.rotation),
      name: state.profile.name, language: state.profile.language };
    for (const [name, value] of Object.entries(values)) dialog.querySelector(`[name="${name}"]`).value = value;
    dialog.querySelector('[name="debug"]').checked = state.debug;
    for (const [name, value] of Object.entries(state.outputs)) dialog.querySelector(`[name="output-${name}"]`).checked = value;
    dialog.querySelector('.prefs-confirm').hidden = true;
    dialog.querySelector('.prefs-debug .prefs-feedback').textContent = '';
    renderEvents();
  }
  function renderUsage() {
    const seconds = value => `${Math.round(value * 10) / 10} s`;
    const rows = [
      ['IRIS reported recognition', seconds(state.usage.reportedRecognitionSeconds)],
      ['Unreported recognition, estimated', seconds(state.usage.estimatedRecognitionSeconds)],
      ['Earlier estimated recognition', seconds(state.usage.recognitionSeconds)],
      ['Sessions without usage reports', String(Math.floor(state.usage.unreportedSessions))],
      ['Detection time, estimated', seconds(state.usage.detectionSeconds)],
      ['Teams time, manual', seconds(state.usage.teamsSeconds)],
      ['Zoom messages sent', String(Math.floor(state.usage.messages))],
      ['Teams messages, manual', String(Math.floor(state.usage.teamsMessages))],
    ];
    const list = dialog.querySelector('.prefs-usage');
    list.replaceChildren();
    for (const [label, value] of rows) {
      const term = document.createElement('dt'), description = document.createElement('dd');
      term.textContent = label; description.textContent = value;
      list.append(term, description);
    }
    const iris = (state.usage.recognitionSeconds + state.usage.reportedRecognitionSeconds + state.usage.estimatedRecognitionSeconds) / 60 * .5;
    const microsoft = state.usage.teamsSeconds / 60 * .004 + state.usage.teamsMessages * .0008;
    dialog.querySelector('.prefs-balance').textContent = `Demo balance ${(state.credits - iris - microsoft).toFixed(4)} credits`;
    dialog.querySelector('.prefs-estimates').textContent =
      `Illustrative estimates · Sign-Speak ${iris.toFixed(4)} · Microsoft ${microsoft.toFixed(4)} credits. Detection cost is excluded. These are not provider prices or bills.`;
  }
  function open(page) {
    ensureDialog();
    currentPage = page;
    resetPending = false;
    dialog.querySelector('#prefs-title').textContent = page === 'settings' ? 'Settings' : 'Usage';
    for (const section of dialog.querySelectorAll('[data-prefs-page]')) section.hidden = section.dataset.prefsPage !== page;
    if (page === 'settings') renderSettings();
    else {
      renderUsage();
      dialog.querySelector('[data-prefs-page="usage"] .prefs-feedback').textContent = '';
    }
    renderStorage();
    if (!dialog.open) {
      opener = document.activeElement;
      dialog.showModal();
    }
    dialog.querySelector('#prefs-title').focus();
  }
  window.addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    try { state = normalizePreferences(event.newValue ? JSON.parse(event.newValue) : {}); }
    catch { return; }
    if (!state.debug) events.length = 0;
    apply();
    onChange(get(), 'storage');
    if (dialog?.open) {
      if (currentPage === 'settings') renderSettings();
      else renderUsage();
    }
  });
  apply();
  function setRotation(value) {
    if (!ROTATIONS.includes(value)) return;
    state.rotation = value; publish('settings');
  }
  return { get, record, debug, setRotation, openSettings: () => open('settings'), openUsage: () => open('usage') };
}
