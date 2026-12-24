# Fotodrucker

Print photos on an Instax Mini Link straight from the browser, also offline.

[![CI](https://github.com/michaelkrisper/fotodrucker/actions/workflows/ci.yml/badge.svg)](https://github.com/michaelkrisper/fotodrucker/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/v/tag/michaelkrisper/fotodrucker?sort=semver&label=version)](https://github.com/michaelkrisper/fotodrucker/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Choose a photo, adjust the preview, print. The app talks to the printer over Web
Bluetooth; there is no account and no upload. It is an installable PWA in plain
JavaScript without any dependency; the user interface is in German.

## Features

- **Preview on the film:** drag, pinch to zoom, turn, portrait or landscape, or
  the whole photo with white borders
- **Share menu:** once installed, a photo shared from the gallery opens right in
  the preview
- **Offline:** after the first visit everything works without a network connection
- **Film and battery** of the printer at a glance
- **Private:** photos never leave the device, except to the printer

## Requirements

- Instax Mini Link. So far the app has only been tested with a simulated printer.
  Square and Wide printers use other image sizes and are refused.
- Chrome or another Chromium browser with
  [Web Bluetooth](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API),
  for example on Android. iPhones and Firefox do not support it.

In the device dialog, pick the entry ending in `(IOS)`: that is the printer's
Bluetooth Low Energy side. Close the vendor app first, the printer accepts only one
connection.

## Development

Node 26 and Google Chrome; nothing to install.

```sh
npm run serve      # http://localhost:8080
npm test           # unit tests, with a simulated printer
npm run test:e2e   # headless Chrome: print, stop the web server, print again
```

## Credits

The printer's protocol was worked out by others:
[javl/InstaxBLE](https://github.com/javl/InstaxBLE),
[dgwilson/ESP32-Instax-Bridge](https://github.com/dgwilson/ESP32-Instax-Bridge) and
[linssenste/instax-link-web](https://github.com/linssenste/instax-link-web).

This is a private project, not affiliated with Fujifilm. Instax is a trademark of
FUJIFILM Corporation.

## License

[MIT](LICENSE)
