/* Browser-only bridge: the staff dashboard tells the workbench when its session is verified.
   SC-95: requests carry the HttpOnly session cookie (same origin); no token is ever passed here. */
(function () {
  'use strict';
  let active = false;
  let ready;
  const sessionReady = new Promise(resolve => { ready = resolve; });
  const origin = window.location.origin;
  window.addEventListener('message',event => {
    if (event.origin !== origin || event.source !== window.parent || event.data?.type !== 'SNCS_SCHEDULER_SESSION') return;
    active = event.data.active === true;
    if (active) ready();
  });
  window.parent.postMessage({type:'SNCS_SCHEDULER_READY'},origin);
  function endpoint(path) {
    return '/api/scheduler?path='+encodeURIComponent(path);
  }
  window.SNCSPortal = {
    assetURL: name => '/api/scheduler?asset='+encodeURIComponent(name),
    async fetch(path,options={}) {
      await sessionReady;
      if (!active) throw new Error('Your staff session has ended. Sign in again.');
      const headers = new Headers(options.headers);
      headers.delete('Authorization');
      const response = await fetch(endpoint(path),{...options,headers,credentials:'same-origin'});
      if ([401,403].includes(response.status)) window.parent.postMessage({type:'SNCS_SCHEDULER_ACCESS_DENIED'},origin);
      return response;
    },
  };
})();
