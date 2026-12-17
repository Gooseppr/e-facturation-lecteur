// Chaîne de lecture du Lot 01 (FUNCTIONAL_SPEC §4), implémentation navigateur.
// Mêmes étapes et mêmes noms de fonctions que moteur/src/efacturation/lecture.py ; la parité est vérifiée par
// tests/navigateur. Toutes les règles de données viennent du contrat (../../contrat/*.json) : rien n'est écrit en dur.

import { controleStructurel, extrairePieceJointe } from "./pdf-lecture.js";

export const VERSION = "1.0.0";
const FICHIERS_CONTRAT = ["codes-erreur.json", "correspondances-bt.json", "lecture-facture.schema.json", "limites.json", "profils.json"];
const NS_UBL_FACTURE = "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2";
const NS_UBL_AVOIR = "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2";
const NS_CII = "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100";
const NS_ZUGFERD1 = "urn:ferd:CrossIndustryDocument:invoice:1p0";
const NS_ERREUR_ANALYSE = ["http://www.w3.org/1999/xhtml", "http://www.mozilla.org/newlayout/xml/parsererror.xml"];
const RE_MONTANT = /^[+-]?[0-9]+(\.[0-9]+)?$/;
const RE_DATE_UBL = /^([0-9]{4})-([0-9]{2})-([0-9]{2})(Z|[+-][0-9]{2}:[0-9]{2})?$/;
const RE_DECLARATION = /^<\?xml\b[^>]*?\bencoding\s*=\s*(['"])([^'"]*)\1/s;
const ESPACES = /^[ \t\r\n]+/;

// --- Contrat -------------------------------------------------------------------------------

async function sha256Hex(octets) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", octets));
  return Array.from(h, (o) => o.toString(16).padStart(2, "0")).join("");
}

export async function chargerContrat(base = new URL("../../contrat/", import.meta.url)) {
  const octets = {};
  for (const nom of FICHIERS_CONTRAT) {
    const rep = await fetch(new URL(nom, base), { cache: "no-store" });
    if (!rep.ok) throw new Error(`contrat introuvable : ${nom}`);
    octets[nom] = new Uint8Array(await rep.arrayBuffer());
  }
  const json = (nom) => JSON.parse(new TextDecoder("utf-8").decode(octets[nom]));
  const correspondances = json("correspondances-bt.json");
  let lignes = "";
  for (const nom of [...FICHIERS_CONTRAT].sort()) lignes += `${nom}:${await sha256Hex(octets[nom])}\n`;
  return {
    correspondances,
    profils: json("profils.json"),
    limites: json("limites.json"),
    codes: Object.fromEntries(json("codes-erreur.json").codes.map((c) => [c.code, c])),
    ns: correspondances.espaces_de_noms,
    prefixeParNs: Object.fromEntries(Object.entries(correspondances.espaces_de_noms).map(([p, uri]) => [uri, p])),
    empreinte: await sha256Hex(new TextEncoder().encode(lignes)),
  };
}

// --- Diagnostics ---------------------------------------------------------------------------

export class Bloquant extends Error {
  constructor(code, details = {}, champ = null) {
    super(code);
    this.code = code; this.details = details; this.champ = champ;
  }
}

class Contexte {
  constructor(c) { this.c = c; this.diagnostics = []; }
  diag(code, details = {}, champ = null) {
    const e = this.c.codes[code];
    return { code, gravite: e.gravite, message: e.message, details, champ };
  }
  signaler(code, details = {}, champ = null) { this.diagnostics.push(this.diag(code, details, champ)); }
}

// --- Étapes 3 et 4 : type, texte -------------------------------------------------------------

function commencePar(o, prefixe, debut = 0) {
  if (o.length < debut + prefixe.length) return false;
  for (let i = 0; i < prefixe.length; i++) if (o[debut + i] !== prefixe[i]) return false;
  return true;
}
const BOM_UTF8 = [0xef, 0xbb, 0xbf];
const BOMS_REFUSES = [[0x00, 0x00, 0xfe, 0xff], [0xff, 0xfe, 0x00, 0x00], [0xfe, 0xff], [0xff, 0xfe]];
const estBlanc = (b) => b === 0x20 || b === 0x09 || b === 0x0d || b === 0x0a;

function contient(o, motif, debut, fin) {
  const f = Math.min(fin, o.length) - motif.length;
  for (let i = Math.max(debut, 0); i <= f; i++) if (commencePar(o, motif, i)) return true;
  return false;
}

export function detecterType(o, c) {
  if (contient(o, [0x25, 0x50, 0x44, 0x46, 0x2d], 0, c.limites.signature_pdf_fenetre_octets)) return "pdf";
  if (BOMS_REFUSES.some((b) => commencePar(o, b)) || contient(o, [0x00, 0x3c], 0, 4) || contient(o, [0x3c, 0x00], 0, 4)) return "xml_encodage_refuse";
  let i = 0;
  while (commencePar(o, BOM_UTF8, i)) i += 3;
  while (i < o.length && estBlanc(o[i])) i++;
  return i < o.length && o[i] === 0x3c ? "xml" : "inconnu";
}

export function decoderTexte(o) {
  const bom = commencePar(o, BOM_UTF8);
  let i = bom ? 3 : 0;
  while (i < o.length && estBlanc(o[i])) i++;
  if (commencePar(o, [0x3c, 0x3f, 0x78, 0x6d, 0x6c], i)) {
    let fin = -1;
    for (let j = i; j < o.length - 1; j++) if (o[j] === 0x3f && o[j + 1] === 0x3e) { fin = j; break; }
    const decl = o.subarray(i, fin !== -1 ? fin + 2 : Math.min(i + 200, o.length));
    const m = RE_DECLARATION.exec(Array.from(decl, (b) => (b < 128 ? String.fromCharCode(b) : "�")).join(""));
    if (m && m[2].trim().toLowerCase() !== "utf-8") throw new Bloquant("LECT_XML_ENCODAGE_NON_PRIS_EN_CHARGE", { encodage_declare: m[2] });
  }
  let texte;
  try {
    texte = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(o);
  } catch {
    throw new Bloquant("LECT_XML_ENCODAGE_NON_PRIS_EN_CHARGE", { motif: "utf8_invalide" });
  }
  if (bom) texte = texte.slice(1);
  if (texte.startsWith("﻿")) throw new Bloquant("LECT_XML_MAL_FORME", { motif: "double_bom" });
  if (!texte.replace(ESPACES, "").startsWith("<")) throw new Bloquant("LECT_XML_MAL_FORME", { motif: "ne_commence_pas_par_chevron" });
  return [texte, bom];
}

// --- Étape 5 : pré-analyse lexicale bornée ----------------------------------------------------

export function preanalyser(texte, c) {
  const profMax = c.limites.profondeur_max, eltsMax = c.limites.elements_max;
  const n = texte.length;
  let i = 0, prof = 0, elements = 0, prologue = true;
  for (;;) {
    i = texte.indexOf("<", i);
    if (i === -1 || i + 1 >= n) return;
    if (texte.startsWith("<!--", i)) {
      const j = texte.indexOf("-->", i + 4); if (j === -1) return; i = j + 3;
    } else if (texte.startsWith("<![CDATA[", i)) {
      const j = texte.indexOf("]]>", i + 9); if (j === -1) return; i = j + 3;
    } else if (texte.startsWith("<?", i)) {
      const j = texte.indexOf("?>", i + 2); if (j === -1) return; i = j + 2;
    } else if (texte.startsWith("<!", i)) {
      if (prologue && texte.startsWith("<!DOCTYPE", i)) throw new Bloquant("LECT_XML_DOCTYPE_INTERDIT");
      i += 2;
    } else if (texte.startsWith("</", i)) {
      const j = texte.indexOf(">", i + 2); if (j === -1) return;
      prof = Math.max(prof - 1, 0); i = j + 1;
    } else {
      let j = i + 1, guillemet = null;
      while (j < n) {
        const ch = texte[j];
        if (guillemet) { if (ch === guillemet) guillemet = null; }
        else if (ch === '"' || ch === "'") guillemet = ch;
        else if (ch === ">") break;
        j++;
      }
      if (j >= n) return;
      prologue = false;
      elements++;
      if (elements > eltsMax) throw new Bloquant("LECT_XML_TROP_D_ELEMENTS", { limite: eltsMax });
      if (texte[j - 1] !== "/") {
        prof++;
        if (prof > profMax) throw new Bloquant("LECT_XML_TROP_PROFOND", { limite: profMax });
      }
      i = j + 1;
    }
  }
}

// --- Étape 6 : analyse ------------------------------------------------------------------------

function analyser(texte) {
  const doc = new DOMParser().parseFromString(texte, "application/xml");
  for (const ns of NS_ERREUR_ANALYSE) if (doc.getElementsByTagNameNS(ns, "parsererror").length) throw new Bloquant("LECT_XML_MAL_FORME");
  return doc;
}

// --- Étapes 7 et 8 : syntaxe et profil --------------------------------------------------------

export function identifierSyntaxe(racine) {
  const ns = racine.namespaceURI, nom = racine.localName;
  if (ns === NS_UBL_FACTURE && nom === "Invoice") return ["UBL", "Invoice"];
  if (ns === NS_UBL_AVOIR && nom === "CreditNote") return ["UBL", "CreditNote"];
  if (ns === NS_CII && nom === "CrossIndustryInvoice") return ["CII", "CrossIndustryInvoice"];
  if (ns === NS_ZUGFERD1 && nom === "CrossIndustryDocument") throw new Bloquant("LECT_SYNTAXE_NON_PRISE_EN_CHARGE", { racine: nom, espace_de_noms: ns });
  throw new Bloquant("LECT_FORMAT_NON_RECONNU", { racine: nom });
}

export function classerProfil(valeur, c) {
  const v = (valeur ?? "").trim();
  for (const r of c.profils.regles) {
    if (r.type === "egalite" && v === r.valeur) return [r.profil, null];
    if (r.type === "prefixe" && r.prefixes.some((p) => v.startsWith(p))) {
      if (r.refus) throw new Bloquant(r.refus, { specification_declaree: v });
      return [r.profil, null];
    }
  }
  return [c.profils.defaut.profil, c.profils.defaut.diagnostic];
}

// --- Étape 9 : extraction ---------------------------------------------------------------------

export function provenance(noeud, c) {
  const etapes = [];
  for (let n = noeud; n && n.nodeType === 1; n = n.parentNode) {
    const prefixe = c.prefixeParNs[n.namespaceURI];
    if (prefixe === undefined) throw new Error(`espace de noms hors contrat : ${n.namespaceURI}`);
    let etape = `${prefixe}:${n.localName}`;
    const parent = n.parentNode;
    if (parent && parent.nodeType === 1) {
      const homonymes = Array.from(parent.children).filter((f) => f.namespaceURI === n.namespaceURI && f.localName === n.localName);
      if (homonymes.length > 1) etape += `[${homonymes.indexOf(n) + 1}]`;
    }
    etapes.push(etape);
  }
  return "/" + etapes.reverse().join("/");
}

export function normaliserMontant(brut) {
  const s0 = brut.trim();
  if (!RE_MONTANT.test(s0)) return null;
  const negatif = s0.startsWith("-");
  const s = s0.replace(/^[+-]/, "");
  const [e, d = ""] = s.split(".");
  const entier = e.replace(/^0+/, "") || "0";
  let r = entier + (d ? "." + d : "");
  if (negatif && /[1-9]/.test(entier + d)) r = "-" + r;
  return r;
}

function dateValide(a, m, j) {
  if (a < 1 || m < 1 || m > 12 || j < 1) return false;
  const bissextile = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
  const jours = [31, bissextile ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  return j <= jours;
}

export function normaliserDate(brut, format, syntaxe) {
  const s = brut.trim();
  if (syntaxe === "CII") {
    if (format !== "102" || !/^[0-9]{8}$/.test(s)) return [null, false];
    const a = +s.slice(0, 4), m = +s.slice(4, 6), j = +s.slice(6);
    return [dateValide(a, m, j) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null, false];
  }
  const m = RE_DATE_UBL.exec(s);
  if (!m || !dateValide(+m[1], +m[2], +m[3])) return [null, false];
  return [`${m[1]}-${m[2]}-${m[3]}`, m[4] !== undefined];
}

function expression(defn, syntaxe, typeRacine) {
  if (syntaxe === "CII") return defn.cii;
  if (typeRacine === "CreditNote" && defn.ubl_creditnote) return defn.ubl_creditnote;
  return defn.ubl;
}

function evaluerNoeuds(contexte, expr, c) {
  const doc = contexte.ownerDocument || contexte;
  const r = doc.evaluate(expr, contexte, (p) => c.ns[p] ?? null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
  const noeuds = [];
  for (let i = 0; i < r.snapshotLength; i++) if (r.snapshotItem(i).nodeType === 1) noeuds.push(r.snapshotItem(i));
  return noeuds;
}

function lireChamp(noeud, ctx, syntaxe, defn) {
  const brut = noeud.textContent;
  const attributs = {};
  for (const a of defn.attributs) if (noeud.hasAttribute(a)) attributs[a] = noeud.getAttribute(a);
  const base = { brut, attributs, provenance: provenance(noeud, ctx.c) };
  const texte = brut.trim();
  if (texte === "") {
    ctx.signaler("LECT_CHAMP_VIDE", {}, defn.id);
    return { statut: "absent", valeur: null, ...base };
  }
  let valeur;
  if (defn.type === "montant" || defn.type === "pourcentage") valeur = normaliserMontant(texte);
  else if (defn.type === "date") {
    let fuseau;
    [valeur, fuseau] = normaliserDate(texte, noeud.getAttribute("format"), syntaxe);
    if (fuseau) ctx.signaler("LECT_DATE_AVEC_FUSEAU", { brut }, defn.id);
  } else valeur = texte;
  if (valeur === null) {
    ctx.signaler("LECT_VALEUR_FORMAT_INATTENDU", { brut }, defn.id);
    return { statut: "format_inattendu", valeur: null, ...base };
  }
  return { statut: "present", valeur, ...base };
}

const absent = () => ({ statut: "absent", valeur: null, brut: null, attributs: {}, provenance: null });

function extraireChamps(contexte, defs, ctx, syntaxe, typeRacine) {
  const champs = {};
  for (const defn of defs) {
    const noeuds = evaluerNoeuds(contexte, expression(defn, syntaxe, typeRacine), ctx.c);
    if (defn.cardinalite.endsWith("..n")) { champs[defn.id] = noeuds.map((n) => lireChamp(n, ctx, syntaxe, defn)); continue; }
    if (!noeuds.length) { champs[defn.id] = absent(); continue; }
    if (noeuds.length > 1) ctx.signaler("LECT_CHAMP_REPETE", { occurrences: noeuds.length }, defn.id);
    champs[defn.id] = lireChamp(noeuds[0], ctx, syntaxe, defn);
  }
  return champs;
}

function extraireDocument(racine, ctx, syntaxe, typeRacine) {
  const corr = ctx.c.correspondances;
  const champs = extraireChamps(racine, corr.champs, ctx, syntaxe, typeRacine);
  for (const g of corr.groupes) {
    champs[g.id] = evaluerNoeuds(racine, expression(g, syntaxe, typeRacine), ctx.c).map((n) => extraireChamps(n, g.champs, ctx, syntaxe, typeRacine));
  }
  const lignes = corr.calcules.find((x) => x.id === "nombre_lignes");
  const r = racine.ownerDocument.evaluate(expression(lignes, syntaxe, typeRacine), racine, (p) => ctx.c.ns[p] ?? null, XPathResult.NUMBER_TYPE, null);
  return { champs, nombre_lignes: Math.trunc(r.numberValue) };
}

// --- Assemblage -------------------------------------------------------------------------------

export async function lire(octets, nom, c) {
  const debut = performance.now();
  const ctx = new Contexte(c);
  const fichier = { nom, taille_octets: octets.length, sha256: await sha256Hex(octets), type_detecte: "inconnu" };
  let detection = null, document = null;
  try {
    try {
      if (octets.length === 0) throw new Bloquant("LECT_FICHIER_VIDE");
      if (octets.length > c.limites.taille_max_pdf_octets) throw new Bloquant("LECT_FICHIER_TROP_VOLUMINEUX", { limite_octets: c.limites.taille_max_pdf_octets });
      const nature = detecterType(octets, c);
      fichier.type_detecte = { pdf: "pdf", xml: "xml", xml_encodage_refuse: "xml" }[nature] ?? "inconnu";
      let conteneur = "xml", piece = null, donneesXml;
      if (nature === "pdf") {
        if (!controleStructurel(octets, c.limites.signature_pdf_fenetre_octets, c.limites.marqueur_eof_fenetre_octets)) throw new Bloquant("LECT_PDF_ILLISIBLE", { motif: "structure" });
        piece = await extrairePieceJointe(octets, c.limites, (code, details) => new Bloquant(code, details));
        if (piece.autres.length) ctx.signaler("LECT_PDF_AUTRES_PIECES_JOINTES", { pieces_jointes: piece.autres });
        conteneur = "pdf"; donneesXml = piece.octets;
        const naturePj = detecterType(donneesXml, c);
        if (naturePj === "xml_encodage_refuse") throw new Bloquant("LECT_XML_ENCODAGE_NON_PRIS_EN_CHARGE", { motif: "utf16_ou_utf32" });
        if (naturePj !== "xml") throw new Bloquant("LECT_XML_MAL_FORME", { motif: "ne_commence_pas_par_chevron" });
      } else {
        if (nature === "xml_encodage_refuse") throw new Bloquant("LECT_XML_ENCODAGE_NON_PRIS_EN_CHARGE", { motif: "utf16_ou_utf32" });
        if (nature === "inconnu") throw new Bloquant("LECT_FORMAT_NON_RECONNU");
        if (octets.length > c.limites.taille_max_xml_octets) throw new Bloquant("LECT_FICHIER_TROP_VOLUMINEUX", { limite_octets: c.limites.taille_max_xml_octets });
        donneesXml = octets;
      }
      const [texte, bom] = decoderTexte(donneesXml);
      preanalyser(texte, c);
      const racine = analyser(texte).documentElement;
      let syntaxe, typeRacine;
      try {
        [syntaxe, typeRacine] = identifierSyntaxe(racine);
      } catch (b) {
        if (b instanceof Bloquant && conteneur === "pdf" && b.code === "LECT_FORMAT_NON_RECONNU") throw new Bloquant("LECT_FX_SYNTAXE_INATTENDUE", b.details);
        throw b;
      }
      if (conteneur === "pdf" && syntaxe !== "CII") throw new Bloquant("LECT_FX_SYNTAXE_INATTENDUE", { racine: typeRacine });
      const bt24 = c.correspondances.champs.find((d) => d.id === "BT-24");
      const n24 = evaluerNoeuds(racine, expression(bt24, syntaxe, typeRacine), c);
      const specification = n24.length ? n24[0].textContent.trim() : null;
      const [profil, avertissement] = classerProfil(specification, c);
      if (avertissement) ctx.signaler(avertissement, { specification_declaree: specification });
      document = extraireDocument(racine, ctx, syntaxe, typeRacine);
      detection = {
        conteneur,
        piece_jointe: piece ? { nom: piece.nom, taille_octets: piece.octets.length } : null,
        pieces_jointes_pdf: piece ? piece.nomsPdf : null,
        verifications_conteneur: piece ? "non_effectuees" : null,
        syntaxe, type_document_racine: typeRacine, specification_declaree: specification || null,
        profil_declare: profil, encodage: "UTF-8", bom,
      };
    } catch (e) {
      if (e instanceof Bloquant) throw e;
      throw new Bloquant("LECT_ERREUR_INTERNE", { motif: "exception" });
    }
  } catch (b) {
    ctx.diagnostics = [ctx.diag(b.code, b.details, b.champ)];
    detection = null; document = null;
  }
  const gravites = new Set(ctx.diagnostics.map((d) => d.gravite));
  const statut = gravites.has("bloquant") ? "non_lu" : gravites.has("avertissement") ? "lu_avec_avertissements" : "lu";
  return {
    contrat_version: c.correspondances.contrat_version,
    statut_lecture: statut,
    fichier, detection, document,
    diagnostics: ctx.diagnostics,
    execution: { outil: "lecteur-web", outil_version: VERSION, duree_ms: Math.round((performance.now() - debut) * 1000) / 1000, contrat_sha256: c.empreinte },
  };
}
