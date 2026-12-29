# Nextcloud Talk pour Firefox

[English](README.MD) | Français

Extension Firefox pour lire et envoyer ses messages [Nextcloud Talk](https://nextcloud.com/talk/)
depuis la barre d'outils ou le panneau latéral. Firefox 140 ou plus récent.

**[Installer depuis addons.mozilla.org](https://addons.mozilla.org/firefox/addon/nextcloud-talk/)**

![Liste des conversations, conversation ouverte et création d'une conversation](icons/screenshot.fr.png)

## Fonctions

- **Conversations** : recherche, filtre des non lues, favoris et brouillons.
- **Messages** : réponses, mentions, réactions, modification et suppression.
- **Création** : le bouton « + » crée une conversation de groupe, ou publique avec un accès par
  lien et un mot de passe si le serveur le permet. Il est masqué si l'administrateur réserve la
  création à d'autres groupes.
- **Partage** : « Copier le lien » dans le menu des conversations publiques.
- **Notifications** : un clic ouvre la conversation dans l'extension. Un bouton des paramètres
  permet de les tester.
- **Raccourci** : `Alt+Maj+T` ouvre l'extension.

## Données

Vos identifiants et vos messages ne sont envoyés qu'au serveur Nextcloud saisi dans les paramètres
de l'extension. Le développeur ne reçoit aucune donnée.

Firefox parle pourtant de « collecte », car Mozilla désigne ainsi
[tout envoi hors du navigateur](https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/),
même vers le serveur de l'utilisateur.

## Développer

```bash
npm ci
npm start        # Firefox avec l'extension chargée
npm run lint     # vérification du manifeste et du code par web-ext
npm test         # tests unitaires
npm run build    # paquet non signé dans web-ext-artifacts/
```

Le développement se fait sur `dev`, avec des messages
[Conventional Commits](https://www.conventionalcommits.org/) : `fix:` et `feat:` déclenchent
une version, `feat!:` une version majeure.

## Publier

1. Ouvrir une pull request de `dev` vers `main` et la merger (merge commit).
2. Release Please ouvre sa pull request de release : la merger.
3. Le tag lance `publish.yml` : vérifications, envoi de la version à addons.mozilla.org, puis
   release GitHub.
4. Mozilla valide la version, puis Firefox met à jour les copies installées.

Mozilla n'accepte une version qu'une fois : si une étape échoue après l'envoi, relancer
uniquement les jobs en échec.

### Réglages du dépôt

| Réglage | Usage |
| --- | --- |
| `AMO_JWT_ISSUER`, `AMO_JWT_SECRET` (secrets de l'environnement `release`) | [Clés d'API Mozilla](https://addons.mozilla.org/developers/addon/api/key/) pour l'envoi des versions |
| `DEV_SYNC_KEY` (secret) et deploy key en écriture | Report des releases sur `dev` |
| Rulesets `Protect` (`main`) et `dev` | Check requis : `ci / frontend` |

Les workflows partagés viennent de [cyr-ius/.github](https://github.com/cyr-ius/.github), dont le
guide « Ouvrir un nouveau dépôt » détaille ces réglages.
