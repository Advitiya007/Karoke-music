// Shadow DOM host that follows fullscreen and YouTube SPA navigation.
export function mount(css) {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647';
  for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, (e) => e.stopPropagation());
  // keep HUD clicks from reaching the player (which would pause the video in fullscreen)
  for (const t of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'wheel']) host.addEventListener(t, (e) => e.stopPropagation());
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style'); style.textContent = css;
  const root = document.createElement('div');
  shadow.append(style, root);
  const attach = () => (document.fullscreenElement || document.body).append(host);
  document.addEventListener('fullscreenchange', attach);
  document.addEventListener('yt-navigate-finish', attach);
  attach();
  return root;
}