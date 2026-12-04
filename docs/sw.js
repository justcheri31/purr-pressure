const home = new URL('./', self.location.href).href;

self.addEventListener('push', event => {
  let body = 'Your workout reminder is ready.';
  try {
    const message = event.data?.json()?.body;
    if (typeof message === 'string') body = message.slice(0, 240);
  } catch {
    // A generic reminder is safe when an old sender uses a different payload.
  }
  event.waitUntil(self.registration.showNotification('Purr Pressure', {
    body,
    icon: new URL('./icon-192.png', home).href,
    tag: 'purr-pressure-reminder',
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const existing = windows.find(client => client.url.startsWith(home));
    if (existing) await existing.focus();
    else await self.clients.openWindow(home);
  })());
});
