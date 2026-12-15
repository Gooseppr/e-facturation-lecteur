# Contrat de données v1.0.0

Ces fichiers sont la **source unique** du contrat de lecture : aucun XPath, code d'erreur, profil, limite ni nom de pièce jointe ne doit être écrit en dur dans le code du lecteur web ou du moteur Python. Spécification : [`docs/DATA_CONTRACT.md`](../docs/DATA_CONTRACT.md).

| Fichier | Contenu |
|---|---|
| `lecture-facture.schema.json` | JSON Schema 2020-12 du résultat de lecture |
| `correspondances-bt.json` | Champs v1.0 (niveaux A et B) : type, cardinalité, XPath 1.0 CII et UBL, attributs conservés, mesure de qualification |
| `profils.json` | Règles ordonnées de reconnaissance du profil déclaré (BT-24) |
| `codes-erreur.json` | Catalogue des diagnostics, avec gravité et message |
| `limites.json` | Limites de ressources et politique des pièces jointes |

## Règles

- Tous les fichiers portent `contrat_version`, qui doit être identique partout.
- Toute modification suit le versionnement SemVer de DATA_CONTRACT §1 (P2) et passe par les tests de `tests/contrat/`.
- Le schéma reprend la liste des champs, des profils et des codes sous forme d'énumérations. Les tests vérifient qu'elle est **identique** aux tables, et que le catalogue des codes est identique à celui de la spécification.

## Empreinte du contrat (`execution.contrat_sha256`)

SHA-256 du texte UTF-8 formé des lignes `<nom du fichier>:<sha256 du fichier>\n`, pour les cinq fichiers ci-dessus, triées par nom de fichier. Le README n'en fait pas partie. Le calcul de référence figure dans `tests/contrat/test_contrat.py` (`empreinte_contrat`). Les deux implémentations devront produire la même valeur.
