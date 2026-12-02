# Audit des extensions ProtPeek — 2 décembre 2026

Périmètre : extensions Chrome/Chromium et Firefox, plugin Zotero, interface et
chargeurs partagés. Base examinée : `2c9943681b58a11a437f459fd381702f7bd834c5`.
Versions préparées : navigateur **0.1.17**, Zotero **0.1.11**.

## Changement demandé

Le lien de pied de page devient **Join Android Beta** et ouvre exclusivement
`https://groups.google.com/g/protpeek-android-app` dans les points d'entrée
Chrome, Firefox et Zotero. Le lien reste visible sur les onglets et après le
chargement d'une structure. Zotero utilise son ouverture de navigateur externe.
L'URL fixe ne contient ni texte d'article, ni identifiant de structure, ni
paramètre de compte ou de suivi ajouté par ProtPeek.

Les permissions et les origines de connexion des manifestes sont inchangées.
Le composant distinct d'invitation à laisser un avis conserve ses liens vers les
stores ; il ne s'agit pas du lien de pied de page remplacé ici.

## Défauts confirmés et corrigés

### P2 — limite des téléchargements contrôlée après allocation

Dans [`fetchStructure.ts`](../../src/structures/loaders/fetchStructure.ts),
`arrayBuffer()` et `text()` lisaient toute la réponse avant de vérifier la limite
de 512 MiB lorsque l'en-tête HTTP était absent ou incorrect. Un gros flux pouvait
donc épuiser la mémoire avant l'affichage de l'erreur.

La lecture compte maintenant les octets au fil des blocs et annule le flux dès
le dépassement. Les réponses rejetées sont également fermées. Les tests couvrent
un en-tête absent ou faux, l'annulation, le repli vers une autre source et les
caractères UTF-8/BOM répartis entre plusieurs blocs. Le test de dépassement
réutilise un vrai bloc immuable de 1 MiB pour dépasser cumulativement la limite
sans allouer un fichier de 513 MiB.

### P2 — confusion entre chaînes `A` et `a`

[`residueSelectionParser.ts`](../../src/sequence/residueSelectionParser.ts)
transformait les identifiants de chaîne en majuscules, alors que le modèle et
le résolveur conservaient leur casse. Une sélection `a:10` pouvait ainsi cibler
`A:10` ou échouer lorsque seule la chaîne minuscule existait.

Le parseur préserve maintenant la casse de la chaîne. Les codes d'acides aminés
conservent leur normalisation. Les régressions vérifient les structures avec
`A` et `a` simultanément, ainsi qu'une chaîne minuscule seule.

### P2 — Zotero ignore une pièce jointe locale disponible

[`article.ts`](../../src/zotero/article.ts) retenait immédiatement le PDF préféré
d'un article, même s'il n'était pas téléchargé. Avec un autre PDF ou HTML local,
le scan demandait à tort de télécharger une pièce jointe.

Pour un article, le résolveur préfère maintenant une pièce jointe compatible
présente localement. Si toutes sont absentes, il conserve le message de
téléchargement existant. Une pièce jointe explicitement sélectionnée reste
respectée. Trois régressions couvrent ces cas.

## Point restant — P3

[`reviewPrompt.ts`](../../src/ui/reviewPrompt.ts) sérialise les opérations par
instance de panneau, alors que plusieurs fenêtres partagent le même stockage.
Deux panneaux simultanés peuvent donc chacun afficher une invitation à laisser
un avis tout en n'en enregistrant qu'une. Un scénario à deux ordonnanceurs a
reproduit `[true, true]` avec un compteur persistant égal à `1` ; après 31 jours,
le même scénario peut dépasser les deux affichages prévus au total.

Ce problème d'interface reste ouvert. Une attribution centralisée dans le
background, ou un verrou partagé entre panneaux, permettrait de le corriger.

## Vérifications et limites

- 517 tests réussis dans 44 fichiers lors de la validation locale.
- TypeScript, ESLint et vérification des manifestes Chrome/Firefox réussis.
- Compilation Zotero et vérification du XPI réussies : destination du lien dans
  le viewer et le bootstrap, contrôles partagés, manifeste, CSP, scripts locaux,
  icônes, XML et intégrité ZIP.
- Les tests de navigation vérifient le libellé, l'URL, le lien unique et le
  callback natif. Le contrôle d'interface en CI vérifie aussi les deux builds
  navigateur dans Chromium avec des API d'extension simulées.
- Revue du scan local, de la messagerie et de ses expéditeurs, des permissions,
  des destinations réseau, des exports et du cycle de vie Zotero. Aucun XSS,
  transfert automatique du texte d'article ou téléchargement vers une origine
  arbitraire n'a été confirmé dans ce périmètre.
- Aucun nouveau test d'installation natif Firefox/Chrome ou de GUI Zotero n'a
  été effectué. Les anciens résultats GUI Zotero restent propres aux versions
  documentées dans [`zotero/VALIDATION.md`](../../zotero/VALIDATION.md).

## Publication vérifiée

La [CI de publication](https://github.com/MOMISBACK/ProtPeek/actions/runs/46928970088)
a terminé avec succès sur le commit
`6705da0d809f5f72cf5ad0ec403ae12c2d4f411f` : validation, contrôle d'interface
navigateur, vérification des paquets et publications navigateur/Zotero.

Les paquets sont disponibles dans les releases
[Browser 0.1.17](https://github.com/MOMISBACK/ProtPeek/releases/tag/browser-v0.1.17)
et [Zotero 0.1.11](https://github.com/MOMISBACK/ProtPeek/releases/tag/zotero-v0.1.11).
Les archives navigateur sont destinées à la distribution ou au chargement de
développement ; leur publication GitHub ne met pas à jour automatiquement les
versions déjà installées depuis les stores. Zotero conserve son installation
manuelle par XPI.
