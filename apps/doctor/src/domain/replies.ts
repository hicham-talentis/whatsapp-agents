/** Every text the patient can receive. Nothing medical, nothing that names another patient. */
export const replies = {
  prescriptionCaption: (doctor: string) => `Votre ordonnance, transmise par ${doctor}.`,
  alreadySent:
    'Votre résultat est bien reçu. Votre ordonnance vous a déjà été envoyée dans cette conversation.',
  notReady:
    'Merci, votre résultat est bien reçu. Votre ordonnance n’est pas encore prête : le cabinet vous la transmettra ici.',
  underReview:
    'Merci, votre document est bien reçu. Le cabinet doit le vérifier avant de vous répondre.',
  sendPdf:
    'Bonjour, pour recevoir votre ordonnance, envoyez votre résultat d’analyse en PDF dans cette conversation.',
  notPdf: 'Ce fichier n’est pas un PDF lisible. Envoyez votre résultat d’analyse au format PDF.',
  unknownSender:
    'Bonjour, ce numéro n’est pas enregistré au cabinet. Contactez le secrétariat pour recevoir vos documents.',
  sendFailed:
    'Votre résultat est bien reçu, mais l’envoi de l’ordonnance a échoué. Le cabinet a été prévenu.',
} as const;

/** Short alert for the doctor: patient reference and reason only, never the document content. */
export function alert(reason: string, patientRef: string | null): string {
  const who = patientRef ? `patient ${patientRef}` : 'numéro inconnu';
  return `À vérifier (${who}) : ${reasonLabel(reason)}. Ouvrez la page du cabinet pour décider.`;
}

export function reasonLabel(reason: string): string {
  const labels: Record<string, string> = {
    unknown_sender: 'message d’un numéro non enregistré',
    patient_mismatch: 'le résultat porte l’identifiant d’un autre patient',
    patient_id_missing: 'aucun identifiant patient trouvé dans le PDF',
    patient_id_ambiguous: 'plusieurs identifiants patient dans le PDF',
    not_pdf: 'le fichier reçu n’est pas un PDF',
    too_large: 'le fichier dépasse 10 Mo',
    download_failed: 'le fichier n’a pas pu être téléchargé',
    no_authorized_prescription: 'aucune ordonnance autorisée pour ce patient',
    send_failed: 'l’envoi de l’ordonnance a échoué',
    send_unknown: 'l’envoi a peut-être échoué : vérifier avant de renvoyer',
    already_sent: 'ordonnance déjà envoyée',
    duplicate_result: 'résultat déjà reçu',
    sent: 'ordonnance envoyée',
    not_a_document: 'message sans PDF',
    wrong_number: 'message reçu sur un autre numéro',
    not_configured: 'numéro du cabinet non configuré',
    authorized: 'ordonnance autorisée',
    revoked: 'autorisation retirée',
    prescription: 'ordonnance',
    patient: 'patient',
    settings: 'réglages',
  };
  return labels[reason] ?? reason;
}
