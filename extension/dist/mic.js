navigator.mediaDevices.getUserMedia({ audio: true }).then(s => {
  s.getTracks().forEach(t => t.stop());
  document.getElementById('s').textContent = 'Allowed. Now click the extension icon on your YouTube tab.';
  setTimeout(() => window.close(), 1500);
}).catch(e => { document.getElementById('s').textContent = 'Failed: ' + e.message; });
