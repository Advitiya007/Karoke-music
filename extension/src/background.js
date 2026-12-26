// The icon only toggles capture for the current tab. The HUD lives inside that tab.
const hasDoc = async () =>
  (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
const hud = (tabId, data) => chrome.tabs.sendMessage(tabId, data).then(() => true, () => false);

async function stop() {
  const { tabId } = await chrome.storage.session.get('tabId');
  if (await hasDoc()) await chrome.offscreen.closeDocument();
  if (tabId) await hud(tabId, { running: false });
  return tabId;
}

chrome.action.onClicked.addListener(async (tab) => {
  if (await hasDoc()) { if (await stop() === tab.id) return; }
  if (!tab.url?.startsWith('https://www.youtube.com/watch')) return;
  const ready = await hud(tab.id, { running: false, error: 'Starting…' });
  chrome.action.setBadgeText({ tabId: tab.id, text: ready ? '' : 'F5' }); // F5 = refresh the tab
  if (!ready) return;
  try {
    await chrome.offscreen.createDocument({ url: 'offscreen.html', reasons: ['USER_MEDIA'],
      justification: 'Score microphone singing against tab audio' });
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    await chrome.storage.session.set({ tabId: tab.id });
    await chrome.runtime.sendMessage({ to: 'off', type: 'start', streamId, tabId: tab.id });
  } catch (e) { await stop(); hud(tab.id, { running: false, error: e.message }); }
});

chrome.runtime.onMessage.addListener((m) => {
  if (m.to === 'hud') {
    hud(m.tabId, m.data);
    if (m.data.running) chrome.storage.local.remove('micAsked');
  }
  if (m.to === 'bg' && m.type === 'fail') (async () => {
    await stop();
    const { micAsked } = await chrome.storage.local.get('micAsked');
    if (m.mic && !micAsked) { // the only extra tab, opened once
      await chrome.storage.local.set({ micAsked: true });
      chrome.tabs.create({ url: chrome.runtime.getURL('mic.html') });
    }
    hud(m.tabId, { running: false, error: m.mic && micAsked
      ? 'Microphone blocked. Allow it in the extension’s site settings.' : m.error });
  })();
});
