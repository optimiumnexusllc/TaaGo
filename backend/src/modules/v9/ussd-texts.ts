/**
 * Textes des menus USSD et SMS par langue. Les traductions locales (bambara, haoussa, zarma)
 * sont des PREMIÈRES VERSIONS : faites-les relire par des locuteurs avant le lancement
 * (le zarma n'est pas activé par défaut). Un écran USSD affiche environ 160 caractères.
 */
export type UssdLang = 'fr' | 'bm' | 'ha' | 'dje';

interface Texts {
  name: string;
  menu: string;
  from: string;
  to: string;
  more: string;
  recipient: string;
  confirm: string;
  abort: string;
  aborted: string;
  booked: string;
  pin: string;
  sms: string;
  noRide: string;
  cancelled: string;
  invalid: string;
  same: string;
  noPlaces: string;
  badPhone: string;
  langSaved: string;
  payWith: string;
  status: Record<string, string>;
}

export const USSD_TEXT: Record<UssdLang, Texts> = {
  fr: {
    name: 'Français',
    menu: '1. Commander une moto\n2. Envoyer un colis\n3. Suivre ma course\n4. Annuler ma course\n5. Langue',
    from: 'Départ :',
    to: 'Arrivée :',
    more: 'Suivant',
    recipient: 'Numéro du destinataire :',
    confirm: 'Confirmer',
    abort: 'Annuler',
    aborted: 'Commande abandonnée.',
    booked: 'Demande envoyée. Prix estimé :',
    pin: 'Code de démarrage',
    sms: 'Un SMS suivra.',
    noRide: 'Aucune course en cours.',
    cancelled: 'Course annulée.',
    invalid: 'Choix invalide.',
    same: 'Départ et arrivée identiques.',
    noPlaces: 'Aucun quartier configuré.',
    badPhone: 'Numéro invalide.',
    langSaved: 'Langue enregistrée.',
    payWith: 'Payer avec :',
    status: { scheduled: 'Course réservée', searching: 'Recherche d’un chauffeur', accepted: 'Chauffeur en route', arrived: 'Chauffeur arrivé', in_progress: 'Course en cours' },
  },
  bm: {
    name: 'Bamanankan',
    menu: '1. Moto ɲini\n2. Bagaji ci\n3. N ka taama lajɛ\n4. N ka taama dabila\n5. Kan',
    from: 'I bɛ bɔ min ?',
    to: 'I bɛ taa min ?',
    more: 'Wɛrɛw',
    recipient: 'Bagaji sɔrɔbaga nimɔrɔ :',
    confirm: 'Sɔn',
    abort: 'Ban',
    aborted: 'A dabilara.',
    booked: 'I ka ɲinini cira. Sɔngɔ :',
    pin: 'Daminɛ kode',
    sms: 'SMS bɛna na.',
    noRide: 'Taama si tɛ sen na.',
    cancelled: 'Taama dabilara.',
    invalid: 'Sugandili tɛ bɛn.',
    same: 'Bɔyɔrɔ ni taayɔrɔ ye kelen ye.',
    noPlaces: 'Yɔrɔw ma labɛn fɔlɔ.',
    badPhone: 'Nimɔrɔ tɛ bɛn.',
    langSaved: 'Kan sugandira.',
    payWith: 'I bɛ sara ni :',
    status: { scheduled: 'Taama labɛnna', searching: 'Mobilibolila bɛ ɲinina', accepted: 'Mobilibolila bɛ na', arrived: 'Mobilibolila sera', in_progress: 'Taama bɛ taa' },
  },
  ha: {
    name: 'Hausa',
    menu: '1. Nemi babur\n2. Aika kaya\n3. Duba tafiyata\n4. Soke tafiyata\n5. Harshe',
    from: 'Daga ina ?',
    to: 'Zuwa ina ?',
    more: 'Wasu',
    recipient: 'Lambar wanda zai karɓa :',
    confirm: 'Tabbatar',
    abort: 'Fasa',
    aborted: 'An fasa.',
    booked: 'An aika buƙatarka. Kuɗi :',
    pin: 'Lambar farawa',
    sms: 'Za ka sami SMS.',
    noRide: 'Babu tafiya yanzu.',
    cancelled: 'An soke tafiya.',
    invalid: 'Zaɓi bai dace ba.',
    same: 'Wurin tashi da isowa ɗaya ne.',
    noPlaces: 'Babu unguwanni tukuna.',
    badPhone: 'Lamba ba daidai ba.',
    langSaved: 'An ajiye harshe.',
    payWith: 'Biya da :',
    status: { scheduled: 'An tsara tafiya', searching: 'Ana neman direba', accepted: 'Direba yana zuwa', arrived: 'Direba ya iso', in_progress: 'Ana tafiya' },
  },
  dje: {
    name: 'Zarma',
    menu: '1. Moto ceeci\n2. Jinay sanba\n3. Ay dirawo guna\n4. Ay dirawo naŋ\n5. Šenni',
    from: 'Man no ni ga hun ?',
    to: 'Man no ni ga koy ?',
    more: 'Afooyaŋ',
    recipient: 'Jinay taakaw nimero :',
    confirm: 'Ayyo',
    abort: 'Kaŋ',
    aborted: 'A naŋ.',
    booked: 'Ni ceeciyaŋo koy. Nooro :',
    pin: 'Šintiyaŋ kode',
    sms: 'SMS ga kaa.',
    noRide: 'Dira kul si no.',
    cancelled: 'Dirawo naŋ.',
    invalid: 'Suubanyaŋ si boori.',
    same: 'Nangu folloŋ no.',
    noPlaces: 'Kwaara kul mana hanse jina.',
    badPhone: 'Nimero si boori.',
    langSaved: 'Šenno jisandi.',
    payWith: 'Bana nda :',
    status: { scheduled: 'Dira hanse', searching: 'I goono ga šofer ceeci', accepted: 'Šofer goono ga kaa', arrived: 'Šofer to', in_progress: 'Dira goono ga te' },
  },
};

/** Minuscules, sans accents ni ponctuation : « Hamdallaye-ACI » → « hamdallaye aci » */
export function normalize(s: string) {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ɛɔɲŋ]+/g, ' ')
    .trim();
}
