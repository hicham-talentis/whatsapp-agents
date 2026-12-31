# whatsapp-agents

Deux agents WhatsApp dans un seul dépôt (NestJS, TypeScript, PostgreSQL) :

- **Exercice 1 : PIOLET.** Un assistant de commande pour un chef de chantier. Il reçoit du texte ou des notes vocales, envoie des devis versionnés et ne réserve le stock qu'après « Je valide le devis N ».
- **Exercice 2 : Cabinet médical.** Le patient envoie son résultat d'analyse en PDF. L'ordonnance que le médecin a autorisée lui revient dans la même conversation, une seule fois, et à la bonne personne.

## Où trouver chaque livrable

| Livrable                               | Emplacement                                                                                   |
| -------------------------------------- | --------------------------------------------------------------------------------------------- |
| Exercice 1, agent PIOLET               | [`apps/piolet`](apps/piolet)                                                                  |
| Exercice 2, ordonnances                | [`apps/doctor`](apps/doctor), PDF fournis dans [`apps/doctor/fixtures`](apps/doctor/fixtures) |
| Client WhatsApp Cloud API (partagé)    | [`packages/whatsapp`](packages/whatsapp) : webhook, signature, envoi, médias                  |
| Pages d'administration (Atomic Design) | [`packages/ui`](packages/ui) : atoms, molecules, organisms, templates                         |
| Terraform Google Cloud                 | [`infra/main.tf`](infra/main.tf)                                                              |
| CI/CD GitHub Actions                   | [`.github/workflows/ci.yml`](.github/workflows/ci.yml)                                        |
| Image Docker (une par app)             | [`Dockerfile`](Dockerfile)                                                                    |
| Configuration                          | [`.env.example`](.env.example)                                                                |

## Commandes testées

Chaque commande ci-dessous a été lancée sur ce dépôt (macOS, Node 24, pnpm 12, Docker), avec le résultat indiqué.

```bash
pnpm install
docker compose up -d                       # PostgreSQL 17 sur le port 5434 : bases piolet, doctor, piolet_test, doctor_test

pnpm format:check                          # Prettier, propre
pnpm build                                 # avant le typecheck : les apps lisent les types compilés des paquets
pnpm typecheck                             # 4 paquets, 0 erreur

# Migrations des bases de test, puis tous les tests, y compris les suites PostgreSQL
PIOLET_DATABASE_URL=postgresql://agents:agents@localhost:5434/piolet_test pnpm --filter @agents/piolet exec prisma migrate deploy
DOCTOR_DATABASE_URL=postgresql://agents:agents@localhost:5434/doctor_test pnpm --filter @agents/doctor exec prisma migrate deploy
PIOLET_TEST_DATABASE_URL=postgresql://agents:agents@localhost:5434/piolet_test \
DOCTOR_TEST_DATABASE_URL=postgresql://agents:agents@localhost:5434/doctor_test \
pnpm test
```

Sans les deux variables `*_TEST_DATABASE_URL`, les suites PostgreSQL sont ignorées et le reste passe sans base de données.

| Paquet              | Tests | Ce qu'ils couvrent                                                                                                                                                                  |
| ------------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/whatsapp` | 13    | Lecture du webhook Meta, signature HMAC, numéros, faux client                                                                                                                       |
| `packages/ui`       | 2     | Échappement du rendu serveur                                                                                                                                                        |
| `apps/piolet`       | 67    | Catalogue et arrondi, lecture des intentions, format du devis, parcours de l'énoncé avec et sans LLM, garde-fous, notes vocales, webhook HTTP, PostgreSQL (réservation concurrente) |
| `apps/doctor`       | 25    | Identification, contrôle de l'identifiant patient dans le PDF, envoi unique, erreurs Meta, webhook HTTP, PostgreSQL (envoi unique en concurrence)                                   |

**PIOLET en trois commandes** (Docker lancé) :

```bash
cp .env.example .env        # une seule fois ; ajouter LLM_API_KEY pour l'IA et les notes vocales
pnpm install                # une seule fois : dépendances
pnpm piolet:setup           # une seule fois, ou après un changement du code : base, compilation, tables
pnpm piolet:start           # lance PIOLET : http://localhost:3001/admin (Ctrl + C pour arrêter)

pnpm piolet:clear-chats     # vide les discussions simulées ; garde le stock, les vocaux et les commandes
```

**Démo locale sans WhatsApp** (testée dans Chrome à 1440 px et 390 px) :

```bash
cp .env.example .env                       # WHATSAPP_MODE=fake par défaut
PIOLET_DATABASE_URL=postgresql://agents:agents@localhost:5434/piolet pnpm --filter @agents/piolet exec prisma migrate deploy
DOCTOR_DATABASE_URL=postgresql://agents:agents@localhost:5434/doctor pnpm --filter @agents/doctor exec prisma migrate deploy
PORT=3001 pnpm --filter @agents/piolet start   # http://localhost:3001/admin  (utilisateur « piolet »)
PORT=3002 pnpm --filter @agents/doctor start   # http://localhost:3002/admin  (utilisateur « medecin »)
```

En mode `fake`, chaque page d'administration affiche un simulateur. Il fait passer les messages par le même code qu'un vrai webhook WhatsApp, et rien ne part.

- **PIOLET** : quatre boutons rejouent le parcours de l'énoncé, et un champ libre accepte du texte ou une note vocale (la note vocale demande `LLM_API_KEY`). Avec cette clé, trois notes vocales d'exemple rejouent aussi le parcours, de la demande à la commande. Ce sont des voix de synthèse ElevenLabs, enregistrées dans [`apps/piolet/fixtures/voice`](apps/piolet/fixtures/voice) : l'application n'appelle pas ElevenLabs. `pnpm --filter @agents/piolet voices:generate` les régénère (demande `ELEVENLABS_API_KEY`).
  Sous chaque réponse simulée, une ligne indique qui a travaillé : l'IA (modèle, durée, outil choisi) ou le code seul.
- **Cabinet** : on choisit l'expéditeur et le PDF fourni à envoyer. La ligne sous la réponse donne la durée et la décision du code (pas d'IA ici).

**Images Docker** (testées : `/health` répond 200 et la page `/admin` s'affiche ; `prisma migrate deploy` tourne depuis l'image) :

```bash
docker build --build-arg APP=piolet -t piolet .
docker build --build-arg APP=doctor -t doctor .
```

**Terraform** (testé avec l'image `hashicorp/terraform` 1.17 et le provider google 8.12.0) :

```bash
cd infra && terraform fmt -check && terraform init -backend=false && terraform validate   # « The configuration is valid. »
```

## Étapes proposées (non exécutées ici)

### 1. Démo WhatsApp réelle avec un numéro configurable

Une app Meta n'a qu'une URL de webhook et un seul App secret. Il faut donc **une app Meta par service**, chacune avec son numéro de test gratuit :

1. Sur developers.facebook.com, créer une app de type « Business », ajouter le produit WhatsApp, puis noter le **Phone number ID** du numéro de test et générer un **token**. Pour une démo qui dure, prendre un token permanent d'utilisateur système.
2. Ajouter les numéros des testeurs dans « To » : en mode test, Meta n'envoie qu'à ces numéros.
3. Pour chaque app, créer `apps/<app>/.env`, lu avant le `.env` racine. Il contient :
   - `WHATSAPP_MODE=meta` ;
   - `WHATSAPP_ACCESS_TOKEN` ;
   - `WHATSAPP_APP_SECRET` (dans App settings > Basic) ;
   - `WHATSAPP_VERIFY_TOKEN` (une valeur au choix) ;
   - le Phone number ID : `PIOLET_PHONE_NUMBER_ID` pour PIOLET, `DOCTOR_PHONE_NUMBER_ID` et `DOCTOR_DISPLAY_PHONE` pour le cabinet ;
   - pour PIOLET, `LLM_API_KEY` (une clé Groq), qui active le LLM et les notes vocales.
4. Exposer le service, par exemple avec `cloudflared tunnel --url http://localhost:3001`. Dans WhatsApp > Configuration, coller `https://<tunnel>/webhook` avec le verify token, puis s'abonner au champ `messages`.
5. Depuis un téléphone testeur, écrire au numéro de test : « Il me faut sept mètres carrés de plaques standard ».

**Changer de numéro.** Pour PIOLET, il suffit de changer `PIOLET_PHONE_NUMBER_ID` (et le token s'il s'agit d'une autre app). Pour le cabinet, le médecin change le numéro dans `/admin` > Réglages, sans redémarrage. Il y dépose aussi ses ordonnances PDF et les autorise.

**Fenêtre de 24 h.** Les réponses partent dans la fenêtre de service client de 24 h ouverte par le message du client. Les deux flux sont toujours déclenchés par le client, donc aucun modèle de message n'est nécessaire.

### 2. Déploiement Google Cloud

`infra/main.tf` décrit la cible :

- un service Cloud Run par app, avec son propre compte de service, qui est son identité d'exécution et que le service désigne par `service_account` ;
- des secrets Secret Manager que seul ce compte peut lire ;
- une instance Cloud SQL PostgreSQL avec une base par app.

Le job `deploy` de la CI construit les images, les pousse dans Artifact Registry, lance la migration (job Cloud Run), puis déploie. Ce job ne se lance que sur `main` et seulement si les variables GCP du dépôt sont renseignées. Rien n'a été appliqué.

### 3. CI/CD (GitHub Actions)

Le fichier est réel : [`.github/workflows/ci.yml`](.github/workflows/ci.yml).

- **Déclencheurs** : chaque pull request, chaque push sur `main`, et le lancement manuel.
- **`checks`** : installation figée, Prettier, build, typecheck, migrations sur un service PostgreSQL, tous les tests (y compris les suites PostgreSQL).
- **`infra`**, en parallèle de `checks` : `terraform fmt -check`, `init -backend=false` et `validate`.
- **`images`** (matrice piolet / doctor) : dépend de `checks` et `infra`, construit l'image et vérifie que `/health` répond.
- **`deploy`** : dépend de `images` et ne tourne que sur `main` quand GCP est configuré. Il s'authentifie par Workload Identity Federation (aucune clé stockée), migre puis déploie.
- **Conditions d'arrêt** : le premier job en échec arrête la suite. Une pull request poussée à nouveau annule l'exécution précédente.

## Architecture

Chaque app suit la même découpe :

```
domain/          règles pures : catalogue et calcul, lecture des intentions, textes, contrôle des PDF
application/     cas d'usage et ports (classes abstraites) : dépôt, client WhatsApp, LLM, transcription
infrastructure/  Prisma (PostgreSQL) et mémoire, adaptateur OpenAI-compatible (Groq)
presentation/    webhook Meta, page /admin (React rendu côté serveur ; seul script client : l'indicateur de saisie du simulateur)
```

Les deux dépôts, mémoire et PostgreSQL, portent les mêmes garanties. En PostgreSQL, ces garanties reposent sur des clés uniques et des mises à jour conditionnelles.

### Exercice 1 : ce que fait le LLM, et ce qu'il ne fait pas

L'agent dispose de trois outils : `propose_quote`, `ask_customer` et `reply`.

**Le modèle** comprend la phrase, tapée ou transcrite, et choisit :

- un devis, avec des références et des quantités ;
- une question, si la demande est ambiguë (par exemple « plaques hydrofuges » sans préciser grand format ou compacte) ;
- une réponse courte.

**Le code** fait tout le reste :

- **Calcul** : le nombre de plaques, arrondi au-dessus (7 m² → 3 plaques STD = 9 m²), les prix, le total et la vérification du stock. Le modèle ne reçoit pas les prix : ils sont absents de ses consignes et retirés de l'historique. Un texte libre du modèle qui parle d'euros, en chiffres ou en lettres, est rejeté.
- **Arguments** : ils sont validés par zod. Une erreur (produit inconnu, quantité invalide, stock insuffisant) est renvoyée au modèle, jamais au client. Le modèle a au plus 3 tours.
- **Validation et annulation** : elles sont lues de façon déterministe (« Je valide le devis 2 », dit ou écrit), sans passer par le modèle. Une hallucination ne peut donc pas passer commande. Juste après un devis, un « oui » ou un « ok » vague reçoit en réponse la phrase exacte à utiliser. Une négation, une question ou une condition (« Je ne valide pas le devis 2 ») ne commande rien : dans le doute, l'assistant redemande.
- **Refus** : un devis remplacé, inconnu ou expiré (24 h, configurable) est refusé.
- **Réservation atomique** : le devis passe de ACTIVE à CONFIRMED, puis le stock est décrémenté sous condition `stock >= pièces`, et la commande `CMD-0001` est créée. C'est tout ou rien : si le stock a baissé entre-temps, rien n'est réservé et le client est prévenu. Deux validations simultanées ne réservent qu'une fois.
- **Ordre et doublons** : les messages d'un même client sont traités dans l'ordre. Un webhook rejoué par Meta est ignoré grâce à l'id du message.
- **Notes vocales** : Whisper (Groq) les transcrit, puis l'assistant renvoie « 🎙️ J'ai compris : « … » » pour que le client corrige une quantité mal entendue avant de valider.
- **Sans clé LLM ou si le LLM tombe** : un lecteur à règles prend le relais et couvre le parcours de l'énoncé.

### Exercice 2 : éviter les envois multiples et les erreurs de destinataire

- **Signature** : la signature `X-Hub-Signature-256` est vérifiée sur le corps brut.
- **Bon numéro** : le message doit être adressé au numéro du médecin (`phone_number_id`).
- **Expéditeur** : il est identifié par une correspondance exacte de son numéro, normalisé, avec un patient. Un numéro inconnu ne reçoit aucun document, seulement un message qui l'invite à contacter le secrétariat, et le médecin est alerté.
- **Contrôle du PDF** : le fichier doit être un vrai PDF (octets de signature). L'identifiant patient lu dans le PDF (« P01 ») doit être celui de l'expéditeur. S'il manque, s'il est ambigu ou s'il ne correspond pas, le message passe « à vérifier » : rien ne part et le médecin est alerté.
- **Ordonnances** : seules celles que le médecin a autorisées partent.
- **Envoi unique** : il y a au plus une livraison par ordonnance (clé unique). Les doublons de webhook, les renvois du même bilan et les messages simultanés ne produisent qu'un envoi.
- **Erreurs Meta** : une erreur 4xx marque l'envoi comme échoué et il peut être renvoyé depuis `/admin`. Un délai dépassé ou une erreur 5xx marque l'envoi « incertain », sans nouvel essai automatique : le médecin décide, plutôt que de risquer un doublon.
- **Journal** : chaque décision y est tracée, et les numéros sont masqués dans les logs.

## Configuration

Tout passe par des variables d'environnement, vérifiées au démarrage (voir [`.env.example`](.env.example)) : un secret manquant arrête le service au lieu de le faire échouer plus tard. Les fichiers `.env` ne sont jamais versionnés. Le numéro et les ordonnances du médecin sont stockés en base et se modifient depuis `/admin`, protégée par un mot de passe.
