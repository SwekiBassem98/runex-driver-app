/**
 * Motifs proposés au livreur (liste fournie par RUNEX, 08/12). Les mêmes
 * listes figurent côté plateforme (`MOTIFS_REPORT` / `MOTIFS_RETOUR` de
 * @logixpress/types). Le motif et la note libre du livreur sont envoyés
 * séparément ; l'exploitation et l'expéditeur lisent les deux.
 */
export const MOTIFS_REPORT = [
  'Pas de réponse',
  'Colis daté',
  'Confirmation rendez-vous',
  'Téléphone fermé',
  'Le client refuse l’appel',
  'Numéro incorrect',
  'Adresse incorrecte',
] as const;

export const MOTIFS_RETOUR = [
  'Client a annulé le colis',
  'Téléphone fermé',
  'Client a bloqué le numéro du livreur',
  'Montant non conforme',
  'Contenu du colis non conforme',
  '3ème tentative',
] as const;
