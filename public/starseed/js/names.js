// Name + identity generation for colonists. Starfleet frontier flavor.
export const FIRST_NAMES = [
  'Arik','Bress','Chaxon','Dalea','Enrix','Farel','Gella','Havo','Ilona','Jarvis',
  'Koryn','Lennier','Marek','Navia','Ordo','Prela','Quen','Ranna','Sorel','Tegal',
  'Una','Vrex','Wren','Yegar','Zala','Beckett','Ciera','Dax','Elyra','Torval',
  'Gwen','Havik','Ilyana','Jomal','Kel','Lira','Mott','Nissa','Oric','Pia',
  'Rook','Sable','Toreth','Umina','Vance','Asha','Bran','Cass','Dell','Erio',
  'Farrow','Gildea','Heck','Marek','Sela','Tovis','Ryn','Odessa','Cal','Nima',
  'Aren','Tavik','Selka','Jorun','Meera','Rivan','TARa','Deanna','Samara','Peliam'
];

export const SURNAMES = [
  'Ashford','Brightwater','Calloway','Draycott','Emberly','Fenwick',
  'Grimsby','Hollowell','Ivanescu','Kestrel','Lowmere','Maroney','Nettleford',
  'Overton','Pinecrest','Quaying','Rookesby','Stonebridge','Thornbury',
  'Undermoor','Veiling','Westlake','Ridley','Alston','Belfry','Crannoch',
  'Dunmore','Elderbrook','Fallowfield','Gale','Harrow','Merryweather',
  'Chakotay','Oislin','Vasquez','Nacelle','Tarell','Koori','Santana','Palera',
  'Rhymus','Tellig','Bassador','Cormorant','Meridian','Vandel','Astrega'
];

// Federation-era places and histories for colonist backstories
export const PLACES = [
  'the Lisbon rebuilding programs','Mars, back during the colonial programs',
  'a habitat orbiting Deneb Kaitos','the Bajoran relief convoys','Utopia Planitia',
  'a cargo hauler out of Tellun','the terraforming crews of Makar III',
  'Starbase 47','the refugee camps after the Xindi war',
  'a research annex on Vega IX','the asteroid mines of the Belt','Alpha Oni\'s fleet yards'
];

const SKILLS = [
  'hydroponics','warp-field diagnostics','atmospheric processing',
  'exobiology','structural fabrication','geological surveying',
  'replicator maintenance','subspace antenna rigging','medical triage',
  'shuttle piloting'
];

const RELS = [
  'grandmother','former duty officer','an old Starfleet instructor',
  'an aunt who ran a freighter','the colony marshal','a Bolian surveyor',
  'a Trill-trained medic','an uncle in Starfleet Intelligence','a widow next door',
  'a Jajiir engineer'
];

// Personality traits (16). moodBase shifts starting mood; work/social modulate behavior.
export const TRAITS = [
  { id: 'brave',      name: 'Brave',      desc: 'faces danger without flinching.',        work: 1.0,  social: 1.0,  moodBase: 4 },
  { id: 'kind',       name: 'Kind',       desc: 'puts others first.',                     work: 0.95, social: 1.25, moodBase: 6 },
  { id: 'quick',      name: 'Quick-Handed', desc: 'works faster than most.',              work: 1.3,  social: 0.9,  moodBase: 2 },
  { id: 'strong',     name: 'Strong',     desc: 'outlifts and outworks the rest.',        work: 1.25, social: 0.9,  moodBase: 3 },
  { id: 'wary',       name: 'Wary',       desc: 'trusts slowly.',                         work: 1.0,  social: 0.7,  moodBase: -3 },
  { id: 'cheerful',   name: 'Cheerful',   desc: 'keeps spirits up.',                      work: 1.0,  social: 1.2,  moodBase: 8 },
  { id: 'curious',    name: 'Curious',    desc: 'asks questions, pokes at things.',       work: 1.05, social: 1.1,  moodBase: 3 },
  { id: 'stubborn',   name: 'Stubborn',   desc: 'does things the hard way on purpose.',   work: 1.1,  social: 0.8,  moodBase: -2 },
  { id: 'gentle',     name: 'Gentle',     desc: 'soft-spoken and patient.',               work: 0.95, social: 1.15, moodBase: 4 },
  { id: 'sharp',      name: 'Sharp-Tongued', desc: 'cuts with words.',                    work: 1.0,  social: 0.85, moodBase: -1 },
  { id: 'devout',     name: 'Devoted',    desc: 'finds meaning in duty.',                 work: 1.1,  social: 1.0,  moodBase: 3 },
  { id: 'restless',   name: 'Restless',   desc: 'can’t sit still.',                       work: 1.05, social: 1.1,  moodBase: -4 },
  { id: 'humble',     name: 'Humble',     desc: 'credits others first.',                  work: 1.0,  social: 1.1,  moodBase: 2 },
  { id: 'proud',      name: 'Proud',      desc: 'knows their worth.',                     work: 1.15, social: 0.8,  moodBase: 1 },
  { id: 'anxious',    name: 'Anxious',    desc: 'worries out loud.',                      work: 0.9,  social: 1.05, moodBase: -5 },
  { id: 'witty',      name: 'Witty',      desc: 'quick to a joke.',                       work: 1.0,  social: 1.2,  moodBase: 5 }
];

export const JOB_INFO = {
  farmer:    { name: 'Botanist',       color: '#5fbf6a', icon: '🌿' },
  lumber:    { name: 'Geologist',      color: '#d9a04b', icon: '⛏️' },
  fisher:    { name: 'Marine Biologist', color: '#4db8bf', icon: '🌊' },
  builder:   { name: 'Engineer',       color: '#d96a4b', icon: '🔧' },
  builder2:  { name: 'Engineer',       color: '#d96a4b', icon: '🔧' },
  seer:      { name: 'Comms Officer',  color: '#8f9fe8', icon: '📡' },
  elder:     { name: 'Medic',          color: '#c9d4da', icon: '⚕️' },
  worker:    { name: 'Colonist',       color: '#7fa3a8', icon: '🧑‍🚀' },
  child:     { name: 'Youth',          color: '#d6c26a', icon: '🧒' }
};

const BACKSTORY_TEMPLATES = [
  'Grew up in {place} and learned {skill} from {rel}. Signed on when the colony charter opened — someone has to build this place, and I was tired of orbiting other people\'s worlds.',
  'The {rel} of a {skill}-keeper from {place}. Left after a dispute over rations and has not gone back. This rock suits me fine.',
  'Survived a hard winter in {place} when the lifeline cut out. Swore to never be hungry again, and works without complaint.',
  'Raised aboard a freighter out of {place}. {Rel} taught {pronoun} to read sensor static before {pronoun} could read letters. Static is honest. People are not.',
  'A former {skill} specialist from {place} who grew tired of paperwork. The outpost felt like the answer to a very quiet prayer.',
  '{Rel} speaks of {place} the way others speak of home — and of the day {pronoun} would return. Until then, {pronoun} builds here.',
  'Walked for weeks with a {skill} refugee convoy out of {place}. Stayed when the others moved on; this soil surprised {pronoun} into putting down roots.',
  'Last of a {skill} family from {place}. Keeps the old customs alive and trusts very few strangers — but trusts the uniform of the Commander.'
];

export function makeBackstory(rng) {
  const t = rng.pick(BACKSTORY_TEMPLATES);
  return t
    .replaceAll('{place}', rng.pick(PLACES))
    .replaceAll('{skill}', rng.pick(SKILLS))
    .replaceAll('{rel}', rng.pick(RELS))
    .replaceAll('{Rel}', (s) => s[0].toUpperCase() + s.slice(1))
    .replaceAll('{pronoun}', rng.chance(0.5) ? 'he' : 'she');
}

export function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// Starfleet-style vessel names for flavor text
export const SHIPS = [
  'Keystone','Meridian','Pathfinder','Resolute','Constellation','Excalibur',
  'Hood','Intrepid','Hermes','Theseus','Luna','Utopia','Sagan','Voyager\'s kin'
];