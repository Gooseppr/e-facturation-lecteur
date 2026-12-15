# pdf.js (vendorisé)

- Paquet : `pdfjs-dist` 6.5.438 (npm, `https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz`)
- Fichiers repris tels quels : `build/pdf.min.mjs`, `LICENSE`
- Fichier **modifié** : `build/pdf.worker.min.mjs` (amont : SHA-256 `1e64c8240e54735ec5913b37acd5134747799cb8c6bb3777c70adbc01232d2aa`).
  Unique correctif : plafond de décompression par flux dans `DecodeStream.ensureBuffer` (11 Mio, dérivé de
  `contrat/limites.json`), plus une mention de modification en tête de fichier (licence Apache-2.0, §4 b). Produit par
  `node outils/corriger_pdfjs.mjs <amont>` ; l'intégration continue vérifie que le fichier livré = amont + correctif
  (FUNCTIONAL_SPEC §5.1, DECISIONS D-V45).
- Licence : Apache-2.0 (fichier `LICENSE`)
- Empreintes : `SHA256SUMS` (vérifiées en intégration continue, critère D1)
- Non livrés, volontairement : `cmaps/`, `standard_fonts/`, `wasm/`, `iccs/` (le lecteur n'affiche aucune page ; FUNCTIONAL_SPEC §5.6)
- Mise à jour (D-V45) : uniquement par une PR dédiée qui requalifie entièrement pdf.js : nouvelle empreinte amont dans `outils/corriger_pdfjs.mjs`, vérification que `DecodeStream.ensureBuffer` reste l'unique point de croissance des tampons de décodage synchrone, tests C14 à C17 discriminants (échec avec le fichier amont non corrigé), puis intégralité des tests de politique, de parité et de sécurité.
- Portée : un plafond par flux ne garantit pas une limite globale de mémoire.
