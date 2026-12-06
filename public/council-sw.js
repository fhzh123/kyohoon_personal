// 노사협의회 설문 알림용 서비스 워커. 범위는 /work/council 하나입니다.
// 알림에는 응답 원문이 오지 않습니다. 서버가 보낸 짧은 문장만 보여 줍니다.
self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = data.title || '노사협의회 설문';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || '새 응답이 들어왔습니다.',
      icon: '/council/icon-192.png',
      badge: '/council/icon-192.png',
      tag: 'council-response',
      renotify: true,
      data: {url: data.url || '/work/council'},
    }),
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/work/council', self.location.origin)
    .href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
      const open = windows.find(w => w.url.startsWith(self.location.origin + '/work/council'));
      if (open) {
        await open.focus();
        return open.navigate(target).catch(() => null);
      }
      return self.clients.openWindow(target);
    })(),
  );
});
