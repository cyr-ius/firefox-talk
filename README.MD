# Nextcloud Talk for Firefox

English | [Français](README.fr.md)

Firefox extension to read and send your [Nextcloud Talk](https://nextcloud.com/talk/) messages
from the toolbar or the sidebar. Firefox 140 or later.

**[Install from addons.mozilla.org](https://addons.mozilla.org/firefox/addon/nextcloud-talk/)**

![Conversation list, open conversation and creation of a conversation](icons/screenshot.png)

## Features

- **Conversations**: search, unread filter, favorites and drafts.
- **Messages**: replies, mentions, reactions, editing and deletion.
- **Creation**: the “+” button creates a group conversation, or a public one that anyone with the
  link can join, with a password if the server allows it. It is hidden if the administrator
  restricts creation to other groups.
- **Sharing**: “Copy the link” in the menu of public conversations.
- **Notifications**: a click opens the conversation in the extension. A button in the settings
  lets you test them.
- **Shortcut**: `Alt+Shift+T` opens the extension.

## Data

Your credentials and messages are only sent to the Nextcloud server entered in the settings of the
extension. The developer receives no data.

Firefox still mentions data “collection”, because Mozilla uses this word for
[anything sent outside the browser](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/),
even to the user's own server.

## Development

```bash
npm ci
npm start        # Firefox with the extension loaded
npm run lint     # manifest and code checks by web-ext
npm test         # unit tests
npm run build    # unsigned package in web-ext-artifacts/
```

Development happens on `dev`, with
[Conventional Commits](https://www.conventionalcommits.org/) messages: `fix:` and `feat:` trigger
a release, `feat!:` a major one.

## Release

1. Open a pull request from `dev` to `main` and merge it (merge commit).
2. Release Please opens its release pull request: merge it.
3. The tag starts `publish.yml`: checks, upload of the version to addons.mozilla.org, then GitHub
   release.
4. Mozilla approves the version, then Firefox updates the installed copies.

Mozilla accepts a version only once: if a step fails after the upload, only re-run the failed jobs.

### Repository settings

| Setting | Purpose |
| --- | --- |
| `AMO_JWT_ISSUER`, `AMO_JWT_SECRET` (secrets of the `release` environment) | [Mozilla API keys](https://addons.mozilla.org/developers/addon/api/key/) used to upload versions |
| `DEV_SYNC_KEY` (secret) and a deploy key with write access | Brings releases back to `dev` |
| `Protect` (`main`) and `dev` rulesets | Required check: `ci / frontend` |

The shared workflows come from [cyr-ius/.github](https://github.com/cyr-ius/.github), whose
“Ouvrir un nouveau dépôt” guide (in French) details these settings.
