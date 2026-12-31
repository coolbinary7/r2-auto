# Track ID — serveur

L’interface publique se trouve dans `docs/track-id/`. Le serveur Cloudflare Worker reçoit les demandes, les enregistre dans D1, propose le tableau interne protégé par mot de passe et envoie une notification par Resend.

## Mise en service

1. Créer une base D1 `track-id` dans Cloudflare et copier son identifiant dans `wrangler.toml`.
2. Depuis ce dossier, exécuter `npx wrangler d1 execute track-id --remote --file=schema.sql`.
3. Définir les secrets du Worker : `ADMIN_PASSWORD` (mot de passe long), `SESSION_SECRET` (valeur aléatoire longue) et `RESEND_API_KEY`.
4. Définir `NOTIFICATION_EMAIL` et `RESEND_FROM` avec l’adresse de réception et un expéditeur vérifié chez Resend.
5. Exécuter `npx wrangler deploy`.
6. Remplacer l’URL dans `docs/track-id/config.js` par l’URL `workers.dev` retournée.
7. Déployer le dossier `docs/` avec GitHub Pages. Le formulaire sera alors accessible à `https://coolbinary7.github.io/r2-auto/track-id/`; l’espace interne est `.../track-id/admin.html`.

Exemple de configuration des secrets :

```sh
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put RESEND_API_KEY
```

Définis aussi `NOTIFICATION_EMAIL` et `RESEND_FROM` comme secrets avec `npx wrangler secret put NOTIFICATION_EMAIL` et `npx wrangler secret put RESEND_FROM`, afin que les adresses ne soient pas publiées dans GitHub. Le lien audio et la cover sont stockés comme URL; aucun fichier n’est transféré. Le type Free est conservé dans les demandes, mais ne génère pas de texte Auto R2 tant que ses règles n’ont pas été définies.

## API

- `POST /api/submissions` — demande publique.
- `POST /api/admin/login` — session interne signée, valable 8 heures.
- `GET /api/admin/submissions` — tableau des demandes.
- `PATCH /api/admin/submissions/:id` — mise à jour de l’état.
- `GET /api/health` — état du Worker.

Les notifications sont tentées après l’enregistrement. Le tableau affiche leur état même si l’e-mail échoue.
