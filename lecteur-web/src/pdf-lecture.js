// Phase PDF (FUNCTIONAL_SPEC §4.1, étapes P1 à P3 ; politique §4.2). Seul module qui importe pdf.js.
// Les règles de politique sont appliquées ici par notre code, indépendamment des comportements de pdf.js (D-V41) :
// - contrôle structurel (%PDF-, %%EOF) avant tout appel à pdf.js, sans réparation ;
// - refus de tout PDF chiffré, y compris sans mot de passe d'ouverture (pdf.js l'ouvrirait et livrerait la pièce jointe) ;
// - pièces jointes du catalogue (/EmbeddedFiles) seulement ; choix du candidat selon le contrat, sans sélection ;
// - délai de 15 s sur toute la phase PDF (ouverture, métadonnées, pièces jointes) : DEMANDE d'interruption
//   (loadingTask.destroy()), sans garantie de terminaison (D-V37) ;
// - plafond de décompression par flux (§5.1, D-V45) : appliqué dans le worker par l'unique correctif de pdf.js
//   (outils/corriger_pdfjs.mjs) ; atteint sur la pièce jointe retenue, il donne LECT_FICHIER_TROP_VOLUMINEUX.
import * as pdfjs from "../vendor/pdfjs/pdf.min.mjs";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;

// Options imposées (FUNCTIONAL_SPEC §5.6) : aucun rendu, aucun chargement différé (cmaps, polices, wasm, icc).
export const OPTIONS_PDFJS = Object.freeze({
  isEvalSupported: false,
  enableXfa: false,
  useWorkerFetch: false,
  useSystemFonts: false,
  disableFontFace: true,
  stopAtErrors: true,
});

function trouver(o, motif, debut, fin) {
  outer: for (let i = Math.max(debut, 0); i <= Math.min(fin, o.length) - motif.length; i++) {
    for (let k = 0; k < motif.length; k++) if (o[i + k] !== motif[k]) continue outer;
    return true;
  }
  return false;
}

export function controleStructurel(o, fenetreTete, fenetreFin) {
  const pdf = [0x25, 0x50, 0x44, 0x46, 0x2d], eof = [0x25, 0x25, 0x45, 0x4f, 0x46];
  return trouver(o, pdf, 0, fenetreTete) && trouver(o, eof, o.length - fenetreFin, o.length);
}

const MESSAGE_PLAFOND = "efacturation:plafond-decompression"; // voir outils/corriger_pdfjs.mjs

function avecDelai(promesse, ms, surDelai) {
  let minuterie;
  const delai = new Promise((_, rejeter) => { minuterie = setTimeout(() => { surDelai(); rejeter(new Error("delai")); }, ms); });
  return Promise.race([promesse, delai]).finally(() => clearTimeout(minuterie));
}

export async function extrairePieceJointe(octets, limites, bloquant) {
  // pdf.js peut transférer le tampon au worker : on lui passe une copie, pour garder les octets d'origine intacts.
  const tache = pdfjs.getDocument({ data: octets.slice(), ...OPTIONS_PDFJS });
  const echeance = Date.now() + limites.delai_phase_pdf_ms;
  let delaiDepasse = false;
  // Chaque appel à pdf.js est soumis au temps restant avant l'échéance commune de la phase PDF.
  const etape = (promesse) => avecDelai(promesse, Math.max(0, echeance - Date.now()), () => { delaiDepasse = true; tache.destroy(); });
  const surErreur = (e) => {
    if (delaiDepasse) return bloquant("LECT_DELAI_DEPASSE", { delai_ms: limites.delai_phase_pdf_ms });
    if (typeof e?.code === "string" && e.code.startsWith("LECT_")) return e; // nos diagnostics (PasswordException a aussi un code)
    return null;
  };
  try {
    let doc;
    try {
      doc = await etape(tache.promise);
    } catch (e) {
      const b = surErreur(e);
      if (b) throw b;
      if (e && e.name === "PasswordException") throw bloquant("LECT_PDF_CHIFFRE", {});
      throw bloquant("LECT_PDF_ILLISIBLE", { motif: "bibliotheque" });
    }
    let pieces;
    try {
      const info = (await etape(doc.getMetadata())).info || {};
      if (info.EncryptFilterName) throw bloquant("LECT_PDF_CHIFFRE", {});
      pieces = await etape(doc.getAttachments());
    } catch (e) {
      throw surErreur(e) ?? bloquant("LECT_PDF_ILLISIBLE", { motif: "bibliotheque" });
    }
    const entrees = pieces ? [...pieces.entries()].slice(0, limites.pieces_jointes_examinees_max) : [];
    const noms = entrees.map(([, p]) => p.filename).sort();
    const admis = new Set(limites.pieces_jointes_candidates);
    const candidates = entrees.filter(([, p]) => admis.has(p.filename.toLowerCase()));
    if (!candidates.length) throw bloquant("LECT_PDF_SANS_XML_FACTURX", { pieces_jointes: noms });
    if (candidates.length > 1) throw bloquant("LECT_FX_PLUSIEURS_XML", { candidats: candidates.map(([, p]) => p.filename).sort() });
    const [id, retenue] = candidates[0];
    if (retenue.filename !== limites.piece_jointe_lue) throw bloquant("LECT_FX_NOM_PJ_NON_PRIS_EN_CHARGE", { nom: retenue.filename });
    const tropVolumineux = () => bloquant("LECT_FICHIER_TROP_VOLUMINEUX", { limite_octets: limites.taille_max_xml_octets, piece_jointe: retenue.filename });
    let contenu;
    try {
      const r = await etape(doc.getAttachmentContent(id));
      contenu = new Uint8Array(r.content ?? r);
    } catch (e) {
      const b = surErreur(e);
      if (b) throw b;
      // Plafond de décompression atteint dans le worker : la pièce jointe dépasse la taille maximale d'un XML.
      if (String(e?.message ?? "").includes(MESSAGE_PLAFOND)) throw tropVolumineux();
      throw bloquant("LECT_PDF_ILLISIBLE", { motif: "bibliotheque" });
    }
    if (contenu.length > limites.taille_max_xml_octets) throw tropVolumineux();
    return { nom: retenue.filename, octets: contenu, nomsPdf: noms, autres: noms.filter((n) => n !== retenue.filename) };
  } finally {
    // Libération (FUNCTIONAL_SPEC §5.5) ; en cas de délai, destroy() a déjà été demandé.
    if (!delaiDepasse) tache.destroy().catch(() => {});
  }
}
