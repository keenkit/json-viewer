# KeenKit JSON Viewer

Read JSON responses and eligible plain-text JSON as a collapsible, searchable tree in Chrome, Microsoft Edge, and Firefox. View the raw source and copy a value or its JSONPath.

KeenKit JSON Viewer is for people who open API responses in the browser and need to find a value inside a large document. It gives you a tree and search in the tab where the response already is, so you can work without pasting the response into a separate service.

For availability, see https://keenkit.app/json-viewer/.

## Permissions

| Access | Why it is used |
| --- | --- |
| Content script on HTTP and HTTPS pages | Checks top-level documents for eligible JSON and displays the viewer. |
| Web-accessible viewer modules | Allows the content script to load the bundled viewer and its styles. Chrome and Edge use session-specific resource URLs. |
| Firefox HTTP and HTTPS host access | Allows the Firefox port to inspect top-level response headers on eligible sites. |
| Firefox `webRequest` | Reads top-level response headers to identify eligible JSON responses. |
| Firefox `webRequestBlocking` | Adjusts eligible response headers so Firefox exposes the original JSON text to the viewer. |

## Privacy

Page text and search terms are processed in the browser. KeenKit receives neither and the extension keeps no persistent copy. Copy buttons write to the system clipboard when clicked. [Privacy policy](https://keenkit.app/json-viewer/privacy)

## Build and test

The checked-in extension files are ready to load. In Chrome or Edge, open the browser’s extensions page, enable developer mode, choose **Load unpacked**, and select `extension/`.

In Firefox, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `firefox/manifest.json`.

Pack with Python 3.11 or later. The ZIP is written to `dist/`.

```sh
python3 scripts/pack.py extension
```

Move the Chromium ZIP before packing Firefox. Both builds use the same output name for a given version.

```sh
mv "dist/json-viewer-<version>.zip" "dist/json-viewer-chromium-<version>.zip"
python3 scripts/pack.py firefox
mv "dist/json-viewer-<version>.zip" "dist/json-viewer-firefox-<version>.zip"
```

Substitute the version from the corresponding manifest in each filename.

Run the unit tests with Node.js 24. They require no npm dependencies.

```sh
npm run test:unit
```

For the headless Chromium end-to-end tests, install the development dependency and browser once. Run the suite with `DISPLAY` unset.

```sh
npm install
npx playwright install chromium
npm run test:e2e
```

## Verify a store package

Check out the source for the version shown in your installed extension. Give the verifier a downloaded store package or a locally built ZIP.

```sh
python3 scripts/verify_package.py /path/to/package.crx extension
```

For Firefox, run `python3 scripts/verify_package.py /path/to/package.xpi firefox`.

The script reads ZIP, CRX2, CRX3, and XPI payloads. It compares the SHA-256 of every extension file and reports missing, extra, and changed files. It lists any recognized store-generated signing metadata it skips. Package signature validation is a separate check performed by the browser.

## License and security

[MIT License](LICENSE). Report security issues privately to support@keenkit.app. See [Security](SECURITY.md).

Written and reviewed by AI agents (OpenAI Codex and Anthropic Claude); every release passes an adversarial review.
