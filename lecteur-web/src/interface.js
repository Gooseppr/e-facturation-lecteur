// Interface du lecteur (FUNCTIONAL_SPEC §3.1, §5.5, §5.6 ; incrément 5b, D-V46).
// Règles : toute valeur lue est insérée par textContent (jamais innerHTML) ; rien n'est écrit dans la console ;
// rien n'est conservé (ni stockage, ni cookie) ; l'export est produit localement et son URL est révoquée.
// La lecture elle-même est faite par lecture.js : ce module ne fait que présenter son résultat.
import { chargerContrat, lire } from "./lecture.js";

const contrat = chargerContrat();
// Point d'entrée des tests navigateur (tests/navigateur) : même fonction que l'interface.
window.efacturation = { lire: async (octets, nom) => lire(octets, nom, await contrat), pret: contrat.then(() => true) };

// --- Libellés de présentation (vocabulaire imposé : FUNCTIONAL_SPEC §1) -----------------------

const TYPES_DOCUMENT = { 380: "Facture", 381: "Avoir", 384: "Facture rectificative", 389: "Auto-facture" };

const PROFILS = {
  FACTURX_MINIMUM: "Factur-X MINIMUM",
  FACTURX_BASIC_WL: "Factur-X BASIC WL",
  FACTURX_BASIC: "Factur-X BASIC",
  EN16931: "EN 16931 (norme européenne)",
  FACTURX_EXTENDED: "Factur-X EXTENDED",
  EXTENDED_CTC_FR: "EXTENDED-CTC-FR (réforme française)",
  AUTRE_SPECIFICATION_EN16931: "Autre spécification fondée sur EN 16931",
  INCONNU: "Non reconnu",
};
const PROFILS_SANS_LIGNES = new Set(["FACTURX_MINIMUM", "FACTURX_BASIC_WL"]);

const CATEGORIES_TVA = {
  S: "taux normal", Z: "taux zéro", E: "exonération", AE: "autoliquidation", K: "livraison intracommunautaire",
  G: "exportation hors UE", O: "hors du champ de la TVA", L: "IGIC (Canaries)", M: "IPSI (Ceuta et Melilla)",
};

const SYNTAXES = { UBL: "UBL 2.1", CII: "UN/CEFACT CII" };

// Ce que l'utilisateur peut conclure d'un diagnostic bloquant (FUNCTIONAL_SPEC §3.1, point 3).
const CONSEILS = {
  LECT_FICHIER_VIDE: "Vérifiez que vous avez choisi le bon fichier, puis réessayez.",
  LECT_FICHIER_TROP_VOLUMINEUX: "Une facture électronique est en général beaucoup plus petite. Vérifiez qu'il s'agit bien du bon fichier.",
  LECT_FORMAT_NON_RECONNU: "Ce lecteur accepte les fichiers XML UBL ou CII, et les PDF Factur-X. Un PDF ou une image de facture classique ne contient pas de données lisibles par ce lecteur.",
  LECT_SYNTAXE_NON_PRISE_EN_CHARGE: "Demandez à l'émetteur une version actuelle de la facture (Factur-X, UBL ou CII).",
  LECT_PDF_ILLISIBLE: "Le fichier a peut-être été tronqué lors d'un téléchargement ou d'un envoi. Demandez une nouvelle copie à l'émetteur.",
  LECT_PDF_CHIFFRE: "Demandez à l'émetteur une version non protégée de la facture.",
  LECT_PDF_SANS_XML_FACTURX: "Ce lecteur ne lit que les données structurées d'une facture électronique. Il ne se prononce pas sur la recevabilité d'une facture PDF classique.",
  LECT_FX_PLUSIEURS_XML: "Demandez à l'émetteur un PDF ne contenant qu'un seul fichier de données de facture.",
  LECT_FX_NOM_PJ_NON_PRIS_EN_CHARGE: "Le fichier de données existe peut-être bien, mais sous un nom que ce lecteur ne lit pas encore.",
  LECT_FX_SYNTAXE_INATTENDUE: "Demandez à l'émetteur de vérifier la façon dont la facture a été produite.",
  LECT_XML_ENCODAGE_NON_PRIS_EN_CHARGE: "Demandez à l'émetteur une version encodée en UTF-8, l'encodage habituel des factures électroniques.",
  LECT_XML_MAL_FORME: "Le fichier est peut-être incomplet ou a été modifié. Demandez une nouvelle copie à l'émetteur.",
  LECT_XML_DOCTYPE_INTERDIT: "Ne réutilisez pas ce fichier sans vérifier son origine.",
  LECT_XML_TROP_PROFOND: "Ne réutilisez pas ce fichier sans vérifier son origine.",
  LECT_XML_TROP_D_ELEMENTS: "Ne réutilisez pas ce fichier sans vérifier son origine.",
  LECT_PROFIL_ANCIEN_NON_PRIS_EN_CHARGE: "Demandez à l'émetteur une version actuelle de la facture.",
  LECT_DELAI_DEPASSE: "Réessayez. Si le problème persiste, le PDF est peut-être anormalement complexe.",
  LECT_ERREUR_INTERNE: "Réessayez avec le même fichier. Si le problème persiste, il s'agit d'une limite du lecteur, pas forcément d'un problème du fichier.",
};

// Trois niveaux d'affichage (Lot 03) : synthèse, informations de la facture (rubriques repliables), détails
// techniques. Chaque donnée lue reste affichée : seul son emplacement dépend de son usage courant.
const SECTIONS = [
  { id: "document", titre: "Dates et références", champs: ["BT-1", "BT-2", "BT-9", "BT-10", "BT-13", "BT-22"] },
  { id: "vendeur", titre: "Vendeur", champs: ["BT-27", "BT-28", "BT-30", "BT-31", "BT-35", "BT-38", "BT-37", "BT-40"], partie: true },
  { id: "acheteur", titre: "Acheteur", champs: ["BT-44", "BT-47", "BT-48", "BT-50", "BT-53", "BT-52", "BT-55"], partie: true },
  { id: "montants", titre: "Montants", champs: ["BT-106", "BT-107", "BT-108", "BT-109", "BT-110", "BT-112", "BT-113", "BT-115"] },
];
// Codes et données moins courantes : présentés dans les détails techniques.
const COMPLEMENTAIRES = ["BT-3", "BT-5", "BT-23", "BT-34", "BT-49"];
const TECHNIQUES = new Set(["BT-24", ...COMPLEMENTAIRES]);
// Rubriques ouvertes d'office sur un écran large ; repliées sur un téléphone.
const ECRAN_LARGE = "(min-width: 48rem)";

const ABSENT = "Donnée absente du fichier";

// --- Mise en forme (sans calcul : les montants restent des chaînes décimales, D-V16) ------------

function el(nom, attributs = {}, ...enfants) {
  const n = document.createElement(nom);
  for (const [k, v] of Object.entries(attributs)) {
    if (k === "classe") n.className = v;
    else n.setAttribute(k, v);
  }
  for (const e of enfants) if (e !== null && e !== undefined) n.append(typeof e === "string" ? document.createTextNode(e) : e);
  return n;
}

export function formaterMontant(valeur) {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(valeur);
  if (!m) return valeur;
  const entier = m[2].replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${m[1] ? "−" : ""}${entier}${m[3] !== undefined ? "," + m[3] : ""}`;
}

export function formaterDate(valeur) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(valeur);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : valeur;
}

function libelleTypeDocument(code) {
  return TYPES_DOCUMENT[code] ? `${TYPES_DOCUMENT[code]} (code ${code})` : `Type de document de code ${code}`;
}

// Texte affiché pour un champ ; `devise` sert aux montants.
function texteChamp(def, champ, devise) {
  if (!champ || champ.statut === "absent") return { texte: ABSENT, classe: "absent" };
  if (champ.statut === "format_inattendu") return { texte: `${champ.brut} (forme inattendue, affichée telle quelle)`, classe: "inattendu" };
  const v = champ.valeur;
  switch (def.type) {
    case "montant": {
      const d = champ.attributs.currencyID || devise;
      return { texte: d ? `${formaterMontant(v)} ${d}` : formaterMontant(v) };
    }
    case "pourcentage": return { texte: `${formaterMontant(v)} %` };
    case "date": return { texte: formaterDate(v) };
    default:
      if (def.id === "BT-3") return { texte: libelleTypeDocument(v) };
      if (def.id === "BT-118") return { texte: CATEGORIES_TVA[v] ? `${v} (${CATEGORIES_TVA[v]})` : v };
      if (champ.attributs.schemeID) return { texte: `${v} (schéma ${champ.attributs.schemeID})` };
      return { texte: v };
  }
}

function valeurEnLigne(def, champ, devise) {
  if (Array.isArray(champ)) {
    if (!champ.length) return el("span", { classe: "absent" }, ABSENT);
    return el("ul", { classe: "liste-valeurs" }, ...champ.map((c) => {
      const t = texteChamp(def, c, devise);
      return el("li", t.classe ? { classe: t.classe } : {}, t.texte);
    }));
  }
  const t = texteChamp(def, champ, devise);
  return el("span", t.classe ? { classe: t.classe } : {}, t.texte);
}

function listeDefinitions(lignes) {
  const dl = el("dl", { classe: "donnees" });
  for (const [terme, valeur, classe] of lignes) {
    dl.append(el("div", { classe: classe ? `ligne ${classe}` : "ligne" }, el("dt", {}, terme), el("dd", {}, valeur)));
  }
  return dl;
}

// Rubrique repliable ; son résumé sert de nom au groupe (aria-labelledby), comme un titre de section.
function rubrique(id, titre, ...contenu) {
  const d = el("details", { classe: "rubrique", "aria-labelledby": `titre-${id}` }, el("summary", { id: `titre-${id}` }, titre), ...contenu);
  d.open = window.matchMedia(ECRAN_LARGE).matches;
  return d;
}

// --- Rendu ---------------------------------------------------------------------------------------

function rendreNonLu(r, c) {
  const d = r.diagnostics[0];
  const bloc = el("div", { classe: "encadre encadre-bloquant" },
    el("h3", {}, "Fichier non lu"),
    el("p", { classe: "message" }, d.message),
    CONSEILS[d.code] ? el("p", {}, el("strong", {}, "Ce que vous pouvez en conclure : "), CONSEILS[d.code]) : null);
  const tech = el("details", { classe: "techniques" }, el("summary", {}, "Détails techniques"),
    listeDefinitions([
      ["Fichier", r.fichier.nom],
      ["Taille", `${formaterMontant(String(r.fichier.taille_octets))} octets`],
      ["Type détecté", r.fichier.type_detecte ?? "non déterminé"],
      ["Code du diagnostic", d.code],
      ...Object.entries(d.details || {}).map(([k, v]) => [`Détail : ${k}`, Array.isArray(v) ? v.join(", ") : String(v)]),
      ["Empreinte SHA-256", el("code", {}, r.fichier.sha256)],
    ]));
  return [bloc, tech];
}

function rendreAvertissements(r, defs) {
  const autres = r.diagnostics.filter((d) => d.gravite !== "bloquant");
  if (!autres.length) return null;
  const titre = r.statut_lecture === "lu_avec_avertissements" ? "Avertissements" : "Informations";
  return el("div", { classe: `encadre ${r.statut_lecture === "lu_avec_avertissements" ? "encadre-avertissement" : "encadre-information"}` },
    el("h3", {}, titre),
    el("ul", {}, ...autres.map((d) => el("li", {},
      el("span", { classe: "gravite" }, d.gravite === "avertissement" ? "Avertissement : " : "Information : "),
      d.message,
      d.champ ? ` (donnée concernée : ${defs[d.champ]?.libelle ?? d.champ}, ${d.champ})` : ""))));
}

function rendreLu(r, c) {
  const defs = Object.fromEntries([...c.correspondances.champs, ...c.correspondances.groupes].map((d) => [d.id, d]));
  const champs = r.document.champs;
  const devise = champs["BT-5"]?.valeur ?? null;
  const type = champs["BT-3"]?.valeur;
  const det = r.detection;
  const blocs = [];

  const statut = { lu: "Lu", lu_avec_avertissements: "Lu avec avertissements" }[r.statut_lecture];
  blocs.push(el("p", { classe: `statut statut-${r.statut_lecture}` }, `Statut de la lecture : ${statut}`));
  blocs.push(rendreAvertissements(r, defs));

  // Synthèse
  const v = (id) => valeurEnLigne(defs[id], champs[id], devise);
  blocs.push(el("section", { classe: "synthese", "aria-labelledby": "titre-synthese" },
    el("h3", { id: "titre-synthese" }, "Synthèse"),
    listeDefinitions([
      ["Type de document", type ? (TYPES_DOCUMENT[type] ?? `Code ${type}`) : ABSENT],
      ["Numéro", v("BT-1")],
      ["Date d'émission", v("BT-2")],
      ["Vendeur", v("BT-27"), "ligne-large"],
      ["Acheteur", v("BT-44"), "ligne-large"],
      ["Total TTC", v("BT-112"), "ligne-montant ligne-large"],
      ["Montant à payer", v("BT-115"), "ligne-montant ligne-large"],
    ]),
    // Définition (EN 16931), sans calcul : les deux montants sont ceux du fichier.
    el("p", { classe: "note-montant" }, "Le montant à payer peut différer du total TTC si des acomptes ont déjà été versés, ou en cas d'arrondi.")));

  const mentions = [];
  if (det.conteneur === "pdf") {
    mentions.push("Données CII trouvées dans la pièce jointe factur-x.xml.");
    mentions.push("La conformité du PDF au format Factur-X (PDF/A-3, métadonnées) n'est pas vérifiée.");
  }
  if (type === "381") mentions.push("Avoir : montants exprimés en valeur positive dans les données. Le PDF de l'émetteur peut les afficher en négatif.");
  if (PROFILS_SANS_LIGNES.has(det.profil_declare) && r.document.nombre_lignes === 0) mentions.push("Ce profil ne transporte pas le détail des lignes.");
  if (mentions.length) blocs.push(el("ul", { classe: "mentions" }, ...mentions.map((m) => el("li", {}, m))));

  // Niveau 2 : informations de la facture, en rubriques repliables (vendeur et acheteur côte à côte sur écran large)
  const rubriques = el("section", { classe: "rubriques", "aria-labelledby": "titre-informations" },
    el("h3", { id: "titre-informations" }, "Informations de la facture"));
  const parties = el("div", { classe: "parties" });
  for (const s of SECTIONS) {
    const r = rubrique(s.id, s.titre, listeDefinitions(s.champs.filter((bt) => defs[bt]).map((bt) => [defs[bt].libelle, v(bt)])));
    if (s.partie) { if (!parties.parentNode) rubriques.append(parties); parties.append(r); } else rubriques.append(r);
  }

  // TVA (BG-23)
  const groupe = c.correspondances.groupes.find((g) => g.id === "BG-23");
  const occurrences = champs["BG-23"] ?? [];
  const tva = rubrique("tva", "TVA");
  if (!occurrences.length) {
    tva.append(el("p", { classe: "absent" }, `${ABSENT} : aucune ventilation de la TVA.`));
  } else {
    const table = el("table", {}, el("caption", {}, "Ventilation de la TVA par catégorie et par taux"),
      el("thead", {}, el("tr", {}, ...groupe.champs.map((f) => el("th", { scope: "col" }, f.libelle)))),
      el("tbody", {}, ...occurrences.map((o) => el("tr", {}, ...groupe.champs.map((f) => el("td", {}, valeurEnLigne(f, o[f.id], devise)))))));
    tva.append(el("div", { classe: "defilement", tabindex: "0", role: "region", "aria-label": "Tableau de TVA" }, table));
  }
  rubriques.append(tva);

  // Données éventuellement non classées (garde-fou si le contrat évolue)
  const classes = new Set([...SECTIONS.flatMap((s) => s.champs), ...TECHNIQUES, "BG-23"]);
  const restants = Object.keys(champs).filter((k) => !classes.has(k) && defs[k]);
  if (restants.length) rubriques.append(rubrique("autres", "Autres données", listeDefinitions(restants.map((bt) => [defs[bt].libelle, v(bt)]))));
  blocs.push(rubriques);

  // Niveau 3 : détails techniques
  blocs.push(rendreTechniques(r, c, defs, COMPLEMENTAIRES.filter((bt) => defs[bt]).map((bt) => [`${defs[bt].libelle} (${bt})`, v(bt)])));
  return blocs;
}

function rendreTechniques(r, c, defs, complementaires = []) {
  const det = r.detection;
  const lignes = [
    ["Format", `${SYNTAXES[det.syntaxe] ?? det.syntaxe} (élément racine ${det.type_document_racine})`],
    ["Profil déclaré", `${PROFILS[det.profil_declare] ?? det.profil_declare}`],
    ["Spécification déclarée (BT-24)", det.specification_declaree ?? ABSENT],
    ["Nombre de lignes", String(r.document.nombre_lignes)],
    ["Conteneur", det.conteneur === "pdf" ? "PDF" : "Fichier XML"],
  ];
  if (det.conteneur === "pdf") {
    lignes.push(["Pièce jointe lue", `${det.piece_jointe.nom} (${formaterMontant(String(det.piece_jointe.taille_octets))} octets)`]);
    const autres = det.pieces_jointes_pdf.filter((n) => n !== det.piece_jointe.nom);
    lignes.push(["Autres pièces jointes, non lues", autres.length ? autres.join(", ") : "aucune"]);
  }
  lignes.push(
    ["Encodage", `${det.encodage}${det.bom ? ", avec marque d'ordre des octets (BOM)" : ""}`],
    ["Fichier", r.fichier.nom],
    ["Taille", `${formaterMontant(String(r.fichier.taille_octets))} octets`],
    ["Empreinte SHA-256", el("code", {}, r.fichier.sha256)],
    ["Version du contrat de données", r.contrat_version],
    ["Outil", `${r.execution.outil} ${r.execution.outil_version}`],
  );

  const provenance = [];
  for (const [id, champ] of Object.entries(r.document.champs)) {
    const liste = Array.isArray(champ) ? champ : [champ];
    for (const ch of liste) {
      if (id === "BG-23") {
        for (const [sid, sc] of Object.entries(ch)) if (sc.provenance) provenance.push([sid, defs["BG-23"].champs.find((f) => f.id === sid)?.libelle ?? sid, sc.provenance]);
      } else if (ch.provenance) {
        provenance.push([id, defs[id]?.libelle ?? id, ch.provenance]);
      }
    }
  }
  const tableProvenance = el("table", { classe: "provenance" },
    el("caption", {}, "Provenance de chaque valeur : chemin de l'élément dans le XML"),
    el("thead", {}, el("tr", {}, el("th", { scope: "col" }, "Donnée"), el("th", { scope: "col" }, "Chemin"))),
    el("tbody", {}, ...provenance.map(([id, lib, ch]) => el("tr", {}, el("td", {}, `${lib} (${id})`), el("td", {}, el("code", {}, ch))))));

  const mentions = [el("li", {}, "Lecture des données du fichier. Ce n'est ni une validation, ni un avis de conformité réglementaire.")];
  if (det.conteneur === "pdf") {
    mentions.push(el("li", {}, "Données CII trouvées dans la pièce jointe factur-x.xml."));
    mentions.push(el("li", {}, "La conformité du PDF au format Factur-X (PDF/A-3, métadonnées) n'est pas vérifiée."));
  }
  return el("details", { classe: "techniques" }, el("summary", {}, "Détails techniques"),
    listeDefinitions(lignes),
    complementaires.length ? el("h4", {}, "Codes et données complémentaires") : null,
    complementaires.length ? listeDefinitions(complementaires) : null,
    el("ul", { classe: "mentions" }, ...mentions),
    el("h4", {}, "Provenance des données"),
    el("div", { classe: "defilement", tabindex: "0", role: "region", "aria-label": "Tableau de provenance" }, tableProvenance));
}

function resume(r) {
  if (r.statut_lecture === "non_lu") return `Fichier non lu. ${r.diagnostics[0].message}`;
  const type = r.document.champs["BT-3"]?.valeur;
  const numero = r.document.champs["BT-1"]?.valeur;
  const quoi = `${TYPES_DOCUMENT[type] ?? "Document"}${numero ? " " + numero : ""}`;
  return r.statut_lecture === "lu" ? `Lu : ${quoi}.` : `Lu avec avertissements : ${quoi}.`;
}

// --- Liaison --------------------------------------------------------------------------------------

const etat = document.getElementById("etat");
const zoneResultat = document.getElementById("resultat");
const contenu = document.getElementById("contenu-resultat");
const titreResultat = document.getElementById("titre-resultat");
const champFichier = document.getElementById("fichier");
const depot = document.getElementById("depot");
let resultatCourant = null;
let urlExport = null;
let lectureEnCours = 0;

function revoquerExport() {
  if (urlExport) { URL.revokeObjectURL(urlExport); urlExport = null; }
}

function effacer(message) {
  lectureEnCours++; // un résultat arrivant après l'effacement est ignoré
  revoquerExport();
  resultatCourant = null;
  contenu.replaceChildren();
  zoneResultat.hidden = true;
  zoneResultat.removeAttribute("aria-busy");
  champFichier.value = "";
  etat.textContent = message;
}

async function lireFichier(fichier) {
  const numero = ++lectureEnCours;
  revoquerExport();
  resultatCourant = null;
  contenu.replaceChildren();
  zoneResultat.hidden = true;
  etat.textContent = "Lecture en cours…";
  const c = await contrat;
  const r = await lire(new Uint8Array(await fichier.arrayBuffer()), fichier.name, c);
  if (numero !== lectureEnCours) return; // un autre fichier a été choisi, ou le résultat a été effacé
  resultatCourant = r;
  contenu.replaceChildren(...(r.statut_lecture === "non_lu" ? rendreNonLu(r, c) : rendreLu(r, c)).filter(Boolean));
  zoneResultat.hidden = false;
  etat.textContent = resume(r);
  titreResultat.focus();
}

champFichier.addEventListener("change", () => {
  const f = champFichier.files[0];
  if (f) lireFichier(f);
});

document.getElementById("exporter").addEventListener("click", () => {
  if (!resultatCourant) return;
  revoquerExport();
  urlExport = URL.createObjectURL(new Blob([JSON.stringify(resultatCourant, null, 2)], { type: "application/json" }));
  const a = el("a", { href: urlExport, download: `lecture-${resultatCourant.fichier.nom.replace(/[^A-Za-z0-9._-]+/g, "_")}.json` });
  a.click();
  // Révocation après le démarrage du téléchargement (§5.5) ; « Effacer » révoque aussi.
  setTimeout(revoquerExport, 1000);
});

document.getElementById("effacer").addEventListener("click", () => {
  effacer("Résultat effacé.");
  champFichier.focus();
});

document.getElementById("autre").addEventListener("click", () => {
  effacer("Choisissez un autre fichier.");
  champFichier.focus();
  champFichier.click();
});

// Dépôt d'un fichier : un seul fichier ; la page ne doit jamais naviguer vers un fichier déposé ailleurs.
for (const evt of ["dragover", "drop"]) document.addEventListener(evt, (e) => e.preventDefault());
depot.addEventListener("dragenter", () => depot.classList.add("survol"));
depot.addEventListener("dragleave", () => depot.classList.remove("survol"));
depot.addEventListener("drop", (e) => {
  depot.classList.remove("survol");
  const fichiers = e.dataTransfer?.files ?? [];
  if (fichiers.length !== 1) { etat.textContent = "Déposez un seul fichier à la fois."; return; }
  // Le dépôt remplace la lecture, pas la sélection native. Oublier l'ancien fichier
  // pour que le sélectionner de nouveau déclenche bien l'événement change.
  champFichier.value = "";
  lireFichier(fichiers[0]);
});
