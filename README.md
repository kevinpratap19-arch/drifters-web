# drifters-web

The page of the Drifters app. The Android app checks this repository and installs new versions by itself.

**To publish a new version:** Add file → Upload files → drop the new `index.html` → Commit changes. That's all.

GitHub then tests the page (about 5 minutes), signs it and puts it on the `live` branch. If a test fails,
nothing is published and phones keep the version they have. Progress: the **Actions** tab.

| | |
|---|---|
| `index.html` | the page |
| `tests/` | what is checked before publishing |
| `tools/sign.mjs` | signs the page with the secret `PAGE_SIGNING_KEY` |
| branch `live` | what the phones download (made by the workflow, don't edit) |

The app accepts only pages signed with the owner's private key. That key and all ride data are never stored here.
