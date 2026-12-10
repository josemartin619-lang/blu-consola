/* Consola Operativa · Blu — service worker. Only job: show a notice when someone on the team writes to you or invites you. */
self.addEventListener('install', function(){ self.skipWaiting(); });
self.addEventListener('activate', function(e){ e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function(e){
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) {}
  e.waitUntil(self.registration.showNotification(d.title || 'Consola Operativa', {
    body: d.body || '', tag: d.hilo || 'blu', renotify: true, icon: 'icon-192.png', badge: 'icon-192.png', data: { hilo: d.hilo || '' }
  }));
});
self.addEventListener('notificationclick', function(e){
  e.notification.close();
  var hilo = (e.notification.data && e.notification.data.hilo) || '';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function(list){
    for (var i = 0; i < list.length; i++){
      if ('focus' in list[i]){ list[i].postMessage({ type: 'abrir-hilo', hilo: hilo }); return list[i].focus(); }
    }
    return self.clients.openWindow('./' + (hilo ? '?hilo=' + encodeURIComponent(hilo) : ''));
  }));
});
