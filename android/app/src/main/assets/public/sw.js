/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-7e5eb42b'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "23b20434fce8027d3ed51da71aaa845c"
  }, {
    "url": "pwa-512x512.png",
    "revision": "a029e509f7f125c8752a1c06936723b5"
  }, {
    "url": "pwa-192x192.png",
    "revision": "8266af00d15c4d933ee177701410b0bd"
  }, {
    "url": "index.html",
    "revision": "2b7a1ae2b56ab48bfe648794d8b3dad7"
  }, {
    "url": "icon.svg",
    "revision": "2a9e0e4e411bcc0f261d6b7fb5182a37"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "5a0de10e9d17355a4575a1c849737644"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/web-vMXtFhaw.js",
    "revision": null
  }, {
    "url": "assets/web-DyAelVNz.js",
    "revision": null
  }, {
    "url": "assets/web-DdoGGmlQ.js",
    "revision": null
  }, {
    "url": "assets/web-BQwqe6HH.js",
    "revision": null
  }, {
    "url": "assets/web-BMswNCx3.js",
    "revision": null
  }, {
    "url": "assets/pdf.worker.min-CIqJB0yW.mjs",
    "revision": null
  }, {
    "url": "assets/index-BlUyjpKF.css",
    "revision": null
  }, {
    "url": "assets/index-3MiFZele.js",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "5a0de10e9d17355a4575a1c849737644"
  }, {
    "url": "icon.svg",
    "revision": "2a9e0e4e411bcc0f261d6b7fb5182a37"
  }, {
    "url": "pwa-192x192.png",
    "revision": "8266af00d15c4d933ee177701410b0bd"
  }, {
    "url": "pwa-512x512.png",
    "revision": "a029e509f7f125c8752a1c06936723b5"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "23b20434fce8027d3ed51da71aaa845c"
  }, {
    "url": "manifest.webmanifest",
    "revision": "f252cd7f4c6ea5700b2a42567fe84c6c"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//]
  }));

}));
