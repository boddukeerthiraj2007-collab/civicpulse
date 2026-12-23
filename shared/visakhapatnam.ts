export const VIZAG_DEFAULT_CENTER: [number, number] = [17.6868, 83.2185];
export const VIZAG_DEFAULT_ZOOM = 12;

export type VizagZone = 'city' | 'outer';

export interface VizagArea {
  name: string;
  lat: number;
  lng: number;
  zone: VizagZone;
  zoneLabel: string;
  streets: string[];
  landmarks: string[];
  /** Relative seed weight for realistic sample distribution */
  weight: number;
}

/**
 * Verified coordinates (WGS84 decimal degrees) for 29 Visakhapatnam, Andhra Pradesh areas.
 * Sources cross-checked against Wikipedia / OpenStreetMap / GeoNames reference entries.
 * Clearly distinguishes core city localities ('city') from nearby outer/suburban areas ('outer').
 */
export const VIZAG_AREAS: VizagArea[] = [
  // Core City Areas (GVMC urban core)
  {
    name: 'Gajuwaka',
    lat: 17.6989,
    lng: 83.2185,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['NH-16 Gajuwaka Main Road', 'BC Road', 'Kanithi Road', 'Autonagar Service Road'],
    landmarks: ['Gajuwaka Junction', 'Old Gajuwaka Bus Stop', 'CMR Central Gajuwaka', 'Auto Nagar Gate'],
    weight: 10,
  },
  {
    name: 'MVP Colony',
    lat: 17.7414,
    lng: 83.3387,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['MVP Double Road', 'Sector 4 Main Road', 'Sector 9 Lane', 'Sector 11 Road'],
    landmarks: ['MVP Rythu Bazaar', 'AS Raja Circle', 'Samatha College Stop', 'MVP Sector 1 Park'],
    weight: 9,
  },
  {
    name: 'Madhurawada',
    lat: 17.8017,
    lng: 83.3533,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['NH-16 Madhurawada Stretch', 'Midhilapuri VUDA Colony Road', 'Chandrampalem Road', 'Car Shed Road'],
    landmarks: ['Car Shed Junction', 'Madhurawada Bus Stop', 'Midhilapuri Circle', 'D-Mart Madhurawada'],
    weight: 8,
  },
  {
    name: 'Gopalapatnam',
    lat: 17.7481,
    lng: 83.2187,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Gopalapatnam Main Road', 'Baji Junction Road', 'Kothapalem Road', 'Simhachalam Approach Road'],
    landmarks: ['Gopalapatnam Bus Depot', 'Baji Junction', 'Lakshmi Narasimha Arch', 'Rythu Bazaar Gopalapatnam'],
    weight: 6,
  },
  {
    name: 'NAD Junction',
    lat: 17.7424,
    lng: 83.2366,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['NAD Flyover Service Road', 'Airport Approach Road', 'Kotha Road', 'Butchirajupalem Link Road'],
    landmarks: ['NAD Flyover Junction', 'NAD Bus Stop', 'NSTL Gate Signal', 'Airport Entry Circle'],
    weight: 6,
  },
  {
    name: 'Seethammadhara',
    lat: 17.7425,
    lng: 83.3124,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Seethammadhara Main Road', 'TPT Colony Road', 'Narasimha Nagar Road', 'Balayya Sastry Layout Road'],
    landmarks: ['Seethammadhara Junction', 'Maddilapalem Link Signal', 'Rythu Bazaar Seethammadhara', 'Oxygen Towers Stop'],
    weight: 5,
  },
  {
    name: 'Dwaraka Nagar',
    lat: 17.7287,
    lng: 83.3086,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['1st Lane Dwaraka Nagar', '2nd Lane Dwaraka Nagar', 'Diamond Park Road', 'RTC Complex Road'],
    landmarks: ['RTC Complex Bus Stand', 'Diamond Park Junction', 'Dwaraka Nagar Bus Bay', 'Satya Sai Circle'],
    weight: 6,
  },
  {
    name: 'Jagadamba Junction',
    lat: 17.7124,
    lng: 83.3030,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Jagadamba Main Road', 'Chitralaya Road', 'Daba Gardens Road', 'Purna Market Road'],
    landmarks: ['Jagadamba Theatre Signal', 'CMR Shopping Mall', 'Purna Market Arch', 'Saraswathi Park Corner'],
    weight: 5,
  },
  {
    name: 'RK Beach',
    lat: 17.7142,
    lng: 83.3236,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Beach Road', 'Pandurangapuram Road', 'Maharanipeta Main Road', 'Novotel Approach Road'],
    landmarks: ['Submarine Museum', 'TU 142 Aircraft Museum', 'Kali Temple Stop', 'Victory at Sea Memorial'],
    weight: 5,
  },
  {
    name: 'Rushikonda',
    lat: 17.8025,
    lng: 83.3853,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Beach Road Rushikonda', 'IT SEZ Hill No 2 Road', 'GITAM Approach Road', 'Sagar Nagar Link Road'],
    landmarks: ['Rushikonda Beach Gate', 'GITAM University Main Gate', 'IT Park Hill No 2', 'Sai Priya Resort Turn'],
    weight: 4,
  },
  {
    name: 'PM Palem',
    lat: 17.7917,
    lng: 83.3512,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['PM Palem Main Road', 'Cricket Stadium Road', 'Kommadi Link Road', 'Last Bus Stop Road'],
    landmarks: ['ACA-VDCA Cricket Stadium', 'PM Palem Last Bus Stop', 'Law College Turn', 'Sai Baba Temple PM Palem'],
    weight: 4,
  },
  {
    name: 'Akkayyapalem',
    lat: 17.7393,
    lng: 83.3011,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Akkayyapalem Main Road', '80 Feet Road', 'NH-16 Service Lane', 'Lalitha Nagar Road'],
    landmarks: ['Akkayyapalem 80 Feet Signal', 'Srinivasa Nagar Stop', 'Port Hospital Link', 'Lalitha Nagar Circle'],
    weight: 4,
  },
  {
    name: 'Kancharapalem',
    lat: 17.7362,
    lng: 83.2706,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Kancharapalem Main Road', 'Subhash Nagar Road', 'Urvasai Junction Road', 'Rama Talkies Link'],
    landmarks: ['Kancharapalem Mettu', 'Urvasi Theatre Signal', 'ITI Junction', 'Burma Camp Stop'],
    weight: 4,
  },
  {
    name: 'Malkapuram',
    lat: 17.6880,
    lng: 83.2455,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Malkapuram Main Road', 'Scindia Road', 'Sriharipuram Road', 'Naval Dockyard Approach'],
    landmarks: ['Malkapuram Junction', 'Scindia Bus Stop', 'Coromandel Gate', 'Sriharipuram Circle'],
    weight: 4,
  },
  {
    name: 'Marripalem',
    lat: 17.7408,
    lng: 83.2514,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Marripalem Main Road', 'VUDA Layout Road', 'Kapparada Road', 'NH-16 Marripalem Stretch'],
    landmarks: ['Marripalem Bus Stop', 'Marripalem Railway Gate', 'VUDA Layout Park', '104 Area Signal'],
    weight: 3,
  },
  {
    name: 'Allipuram',
    lat: 17.7193,
    lng: 83.2971,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Allipuram Main Road', 'Daba Gardens Link', 'KGH Down Road', 'Nehru Bazar Street'],
    landmarks: ['Allipuram Market', 'Police Barracks Stop', 'Velampeta Junction', 'Town Hall Approach'],
    weight: 3,
  },
  {
    name: 'Railway New Colony',
    lat: 17.7245,
    lng: 83.2955,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Railway New Colony Main Road', 'Station Approach Road', '4th Town Police Station Road', 'Rly Quarters Lane'],
    landmarks: ['Visakhapatnam Railway Station', 'Sriharipuram Overbridge', 'Railway Park Gate', 'Gnanapuram Signal'],
    weight: 4,
  },
  {
    name: 'Kurmannapalem',
    lat: 17.6850,
    lng: 83.1675,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['NH-16 Kurmannapalem Road', 'Steel Plant Gate Road', 'Duvvada Approach Road', 'Vadlapudi Road'],
    landmarks: ['Kurmannapalem Junction', 'Steel Plant Main Arch', 'Duvvada Railway Link', 'Raju Gari Cheruvu Stop'],
    weight: 4,
  },
  {
    name: 'Pedagantyada',
    lat: 17.6615,
    lng: 83.2104,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Pedagantyada Main Road', 'Gangavaram Port Road', 'BC Road Extension', 'Srinagar Colony Road'],
    landmarks: ['Pedagantyada Bus Stand', 'Gangavaram Port Gate', 'Gajuwaka Market South', 'Nadupuru Junction'],
    weight: 3,
  },
  {
    name: 'Venkojipalem',
    lat: 17.7456,
    lng: 83.3289,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Venkojipalem Main Road', 'NH-16 Service Road', 'HB Colony Link', 'Seethammadhara East Road'],
    landmarks: ['Venkojipalem Junction', 'Maddilapalem Bus Depot East', 'Appughar Link Signal', 'Vijayanagar Palace Turn'],
    weight: 3,
  },
  {
    name: 'Hanumanthawaka',
    lat: 17.7602,
    lng: 83.3258,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Hanumanthawaka Junction Road', 'BRTS Road', 'Health City Approach Road', 'Adarsh Nagar Road'],
    landmarks: ['Hanumanthawaka Junction', 'Kailasagiri Ropeway Base', 'Visakha Valley School Stop', 'Health City Gate'],
    weight: 3,
  },
  {
    name: 'Isukathota',
    lat: 17.7404,
    lng: 83.3267,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Isukathota Main Road', 'NH-16 Isukathota Stretch', 'HB Colony Road', 'MVP Link Lane'],
    landmarks: ['Isukathota Junction', 'KRM Colony Stop', 'Pithapuram Colony Arch', 'Isukathota Rythu Stop'],
    weight: 3,
  },
  {
    name: 'Arilova',
    lat: 17.7679,
    lng: 83.3100,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['Arilova Main Road', 'Health City Road', 'Thota Veedhi', 'Mudasarlova Approach'],
    landmarks: ['Arilova Bus Stop', 'Apollo Health City Gate', 'Mudasarlova Reservoir Turn', 'BRTS Arilova Stop'],
    weight: 3,
  },
  {
    name: 'Yendada',
    lat: 17.7772,
    lng: 83.3628,
    zone: 'city',
    zoneLabel: 'Main City',
    streets: ['NH-16 Yendada Main Road', 'Panorama Hills Road', 'Rushikonda Link Road', 'Law College Road'],
    landmarks: ['Yendada Junction', 'Endada Bus Stop', 'Panorama Hills Gate', 'MVV City Circle'],
    weight: 3,
  },

  // Nearby / Outer Suburban Areas (Outside Core City)
  {
    name: 'Pendurthi',
    lat: 17.8333,
    lng: 83.2000,
    zone: 'outer',
    zoneLabel: 'Nearby Outer Area',
    streets: ['Pendurthi Main Road', 'BRTS Corridor Pendurthi', 'Sabbavaram Road', 'Vepagunta Link Road'],
    landmarks: ['Pendurthi Junction', 'Pendurthi Railway Station', 'Chintalagraharam Stop', 'Sujatha Nagar Circle'],
    weight: 6,
  },
  {
    name: 'Kommadi',
    lat: 17.8428,
    lng: 83.3215,
    zone: 'outer',
    zoneLabel: 'Nearby Outer Area',
    streets: ['Kommadi Junction Road', 'NH-16 Northbound Stretch', 'Swayambhu Nagar Road', 'Bakkanapalem Road'],
    landmarks: ['Kommadi Junction', 'Gayatri Vidya Parishad Stop', 'Chaitanya College Gate', 'Bakkanapalem Turn'],
    weight: 4,
  },
  {
    name: 'Simhachalam',
    lat: 17.7742,
    lng: 83.2319,
    zone: 'outer',
    zoneLabel: 'Nearby Outer Area',
    streets: ['Simhachalam Hill Road', 'Devasthanam Main Road', 'Adivivaram Road', 'Prahaladapuram Road'],
    landmarks: ['Simhachalam Temple Arch', 'Adivivaram Junction', 'Prahaladapuram Bus Stop', 'Pushkarini Gate'],
    weight: 4,
  },
  {
    name: 'Bheemili',
    lat: 17.8846,
    lng: 83.4393,
    zone: 'outer',
    zoneLabel: 'Nearby Outer Area',
    streets: ['Bheemili Beach Road', 'Tagarapuvalasa Road', 'Main Bazar Bheemili', 'Lighthouse Road'],
    landmarks: ['Bheemili Beach Circle', 'Dutch Cemetery Junction', 'Bheemili Clock Tower', 'Tagarapuvalasa Turn'],
    weight: 3,
  },
  {
    name: 'Anakapalle',
    lat: 17.6913,
    lng: 83.0039,
    zone: 'outer',
    zoneLabel: 'Nearby Outer Area',
    streets: ['Anakapalle Main Road', 'NH-16 Anakapalle Bypass', 'Pudimadaka Road', 'NTR Market Road'],
    landmarks: ['Anakapalle RTC Complex', 'NTR Market Junction', 'Anakapalle Railway Station', 'Thummapala Signal'],
    weight: 3,
  },
];

export const VIZAG_AREA_NAMES: string[] = VIZAG_AREAS.map((a) => a.name);

export const VIZAG_AREA_MAP: Record<string, VizagArea> = Object.fromEntries(
  VIZAG_AREAS.map((a) => [a.name, a])
);

export function findVizagArea(name: string | null | undefined): VizagArea | undefined {
  if (!name) return undefined;
  const lower = name.trim().toLowerCase();
  return VIZAG_AREAS.find((a) => a.name.toLowerCase() === lower);
}
