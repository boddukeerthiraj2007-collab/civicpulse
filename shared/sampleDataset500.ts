/**
 * Deterministic 500-record Visakhapatnam Sample Dataset Generator & Ground-Truth Metadata
 *
 * Distribution (exact total = 500):
 * - Group A: 50 reports — Same issue (large pothole, MVP Colony), 50 unique citizens
 * - Group B: 95 reports — Same issue (leaking water pipeline, Gajuwaka), 95 unique citizens
 * - Group C: 40 reports — Same issue (overflowing garbage bin, Beach Road), 1 citizen repeating
 * - Group D: 315 reports — 315 independent incidents across 15 Visakhapatnam areas & 14 issue types
 *
 * IMPORTANT: Ground-truth records are returned in a separate array (`groundTruth`) and stored
 * in a separate admin-only Supabase table (`public.sample_ground_truth`). The duplicate detection
 * algorithm MUST NEVER read `groundTruth` or expected IDs/groups.
 */

export const SAMPLE_SEED_BATCH_ID = 'vizag-500-v1';

export type SampleGroup = 'A' | 'B' | 'C' | 'D';
export type ExpectedDuplicateType =
  | 'group_unique_citizens'
  | 'group_same_citizen_repeat'
  | 'independent';

export interface SampleComplaintRecord {
  complaintId: string;
  citizenId: string;
  citizenName: string;
  title: string;
  description: string;
  /** App canonical category used by existing dashboards & duplicate engine */
  category: string;
  /** Fine-grained issue label (e.g., "Open manholes", "Fallen trees", "Waterlogging") */
  issueType: string;
  area: string;
  street: string;
  landmark: string;
  latitude: number;
  longitude: number;
  submittedAt: string;
  updatedAt: string;
  status: 'Submitted' | 'Under Review' | 'Assigned' | 'In Progress' | 'Resolved';
  priority: 'Low' | 'Medium' | 'High' | 'Critical';
  severity: number; // 1..5
  safetyFlag: boolean;
  isSampleData: true;
  seedBatchId: string;
}

export interface SampleGroundTruthRecord {
  complaintId: string;
  expectedIncidentId: string;
  sampleGroup: SampleGroup;
  expectedDuplicateType: ExpectedDuplicateType;
  expectedUniqueCitizenCount: number;
  expectedTotalReportsInIncident: number;
  seedBatchId: string;
}

export interface GeneratedSampleDataset {
  seedBatchId: string;
  complaints: SampleComplaintRecord[];
  groundTruth: SampleGroundTruthRecord[];
  expectedSummary: {
    totalComplaints: number;
    groupAReports: number;
    groupBReports: number;
    groupCReports: number;
    groupDReports: number;
    expectedMasterIncidents: number;
    reportsInGroupedIncidents: number;
    additionalReportsBeyondFirst: number;
    uniqueCitizensGroupA: number;
    uniqueCitizensGroupB: number;
    uniqueCitizensGroupC: number;
  };
}

// Deterministic mulberry32 PRNG for reproducible coordinates/order/timestamps
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 180+ distinct realistic Andhra/Indian fictional citizen names (guarantees 50 + 95 = 145 unique for A+B alone)
const FIRST_NAMES = [
  'Srinivas', 'Lakshmi', 'Ravi', 'Padma', 'Venkat', 'Anitha', 'Prasad', 'Kavitha', 'Suresh', 'Deepa',
  'Mahesh', 'Swathi', 'Rajesh', 'Bhavani', 'Kiran', 'Sandhya', 'Naresh', 'Madhavi', 'Ramesh', 'Sujatha',
  'Vamsi', 'Niharika', 'Arjun', 'Divya', 'Karthik', 'Sirisha', 'Praveen', 'Jyothi', 'Harish', 'Lavanya',
  'Sai', 'Priya', 'Naveen', 'Shravani', 'Chaitanya', 'Keerthi', 'Sandeep', 'Revathi', 'Ajay', 'Radha',
  'Pavan', 'Sunitha', 'Gopal', 'Vani', 'Tarun', 'Mounika', 'Dinesh', 'Shalini', 'Mohan', 'Ramya',
  'Vinay', 'Usha', 'Nikhil', 'Sravani', 'Raghav', 'Tejaswini', 'Bharath', 'Gayathri', 'Ashok', 'Roopa',
  'Phani', 'Manjula', 'Kishore', 'Saritha', 'Surya', 'Pooja', 'Jagadish', 'Archana', 'Balaji', 'Aparna',
  'Subba', 'Kalyani', 'Satish', 'Sowmya', 'Nagesh', 'Sudha', 'Murali', 'Harika', 'Manoj', 'Sneha',
  'Rakesh', 'Meena', 'Rohit', 'Indira', 'Santosh', 'Nandini', 'Kamesh', 'Varsha', 'Lokeswar', 'Pallavi',
  'Chandra', 'Rekha', 'Seshu', 'Hema', 'Sekhar', 'Prasanna', 'Ganesh', 'Anusha', 'Sridhar', 'Bala',
  'Anand', 'Saroja', 'Vikram', 'Renuka', 'Pratap', 'Sridevi', 'Venu', 'Nirmala', 'Girish', 'Durga',
  'Suman', 'Jansi', 'Babu', 'Latha', 'Krishna', 'Sushma', 'Sudhir', 'Vijaya', 'Madhu', 'Swapna',
  'Shiva', 'Rama', 'Pradeep', 'Naga', 'Raju', 'Sangeetha', 'Vijay', 'Kamala', 'Siva', 'Lata',
  'Amith', 'Aruna', 'Chetan', 'Bindu', 'Dev', 'Chitra', 'Eswar', 'Devi', 'Govind', 'Geetha',
  'Hemanth', 'Jhansi', 'Kalyan', 'Lalitha', 'Lokesh', 'Mamatha', 'Nitin', 'Nitya', 'Omkar', 'Padmaja',
];

const LAST_NAMES = [
  'Rao', 'Reddy', 'Naidu', 'Sarma', 'Kulkarni', 'Murthy', 'Raju', 'Varma', 'Prasad', 'Devi',
  'Kumar', 'Babu', 'Choudary', 'Gupta', 'Nair', 'Iyer', 'Patnaik', 'Patro', 'Sastry', 'Achari',
  'Yadav', 'Goud', 'Setty', 'Chetty', 'Palli', 'Bhat', 'Joshi', 'Verma', 'Das', 'Swamy',
  'Kiran', 'Mohan', 'Ramesh', 'Sekhar', 'Nandam', 'Boddapati', 'Gadde', 'Kolla', 'Lanka', 'Marella',
  'Nalluri', 'Pothula', 'Tadepalli', 'Vemuri', 'Yellapu', 'Pappu', 'Kappala', 'Dandu', 'Vaddi', 'Kancharla',
];

function buildUniqueNameList(count: number): string[] {
  const used = new Set<string>();
  const names: string[] = [];
  for (let i = 0; i < FIRST_NAMES.length && names.length < count; i++) {
    const f = FIRST_NAMES[i];
    const l = LAST_NAMES[(i * 7 + 3) % LAST_NAMES.length];
    const full = `${f} ${l}`;
    if (!used.has(full)) {
      used.add(full);
      names.push(full);
    }
  }
  let idx = 0;
  while (names.length < count) {
    const f = FIRST_NAMES[idx % FIRST_NAMES.length];
    const l = LAST_NAMES[(Math.floor(idx / FIRST_NAMES.length) * 11 + idx * 3 + 5) % LAST_NAMES.length];
    const full = `${f} ${l}`;
    if (!used.has(full)) {
      used.add(full);
      names.push(full);
    }
    idx++;
  }
  return names;
}

// 50 genuinely varied Group A complaints (Large pothole near MVP Colony, MVP Double Road / Rythu Bazaar)
const GROUP_A_DESCRIPTIONS: string[] = [
  'There is a huge pothole on the road near MVP Colony Rythu Bazaar.',
  'The road outside MVP Colony market has a dangerous hole causing bikes to skid.',
  'Vehicles are struggling to cross a damaged section of MVP Double Road.',
  'A deep crater has formed on the street near MVP Rythu Bazaar entrance.',
  'Please repair the broken road surface near MVP Colony immediately.',
  'Big pothole in the middle lane right beside Rythu Bazaar MVP Colony.',
  'Two-wheelers almost fell today because of the wide pothole on MVP Double Road.',
  'Nasty deep pot hole near MVP bazar gate, pls fix fast before rain.',
  'Road caved in slightly forming a massive pothole outside MVP Colony market.',
  'Auto rickshaws are braking hard to avoid a giant pothole on MVP Double Road.',
  'Every morning office traffic slows down due to the huge pit near MVP Rythu Bazaar.',
  'Water collected inside a deep pothole on MVP Double Road making it invisible at night.',
  'Dangerous damaged road patch right in front of the MVP market bus stop.',
  'My scooter rim bent hitting the large crater near MVP Colony Rythu Bazaar.',
  'Tar completely peeled off creating a big hollow pothole on MVP Double Road.',
  'Plz send road team, very bad pothole on MVP Double Road near bazaar.',
  'Serious pothole hazard near MVP Colony market putting cyclists at risk.',
  'Cars scrape their underside going through the broken pit on MVP Double Road.',
  'There is a gaping hole on the asphalt close to MVP Rythu Bazaar.',
  'Broken tarmac turned into a wide deep pothole outside MVP Colony vegetable market.',
  'Elderly pedestrians have trouble crossing because of splashing from the MVP Double Road pothole.',
  'School van had to swerve sharply around the deep road hole near MVP Rythu Bazaar.',
  'Heavy traffic jam forming every evening beside the huge pothole on MVP Double Road.',
  'Surface of MVP Double Road is severely broken with a deep crater near the market.',
  'Rainwater filled pothole on MVP Double Road is hiding sharp loose stones.',
  'Please patch up the giant road cavity in front of MVP Rythu Bazaar.',
  'Worst pothole in the colony right outside MVP market lane entrance.',
  'Big sunken pothole on MVP Double Road, bikes losing balance daily.',
  'Gravel and broken bitumen scattered around a huge hole near MVP Rythu Bazaar.',
  'Nearly met with an accident dodging the deep pothole on MVP Double Road.',
  'A wide jagged hole opened up on MVP Double Road opposite the bazaar gate.',
  'Bus drivers are honking and changing lanes because of the MVP market pothole.',
  'This pothole on MVP Double Road keeps getting deeper every week.',
  'Large road pit right next to the vegetable stalls on MVP Double Road.',
  'Need urgent patchwork for the dangerous pothole near MVP Rythu Bazaar.',
  'Unbearable bump and deep hole on MVP Double Road right after the signal.',
  'Broken asphalt crater is blocking smooth movement near MVP Colony market.',
  'Huge road damage with a deep pothole opposite MVP Rythu Bazaar parking.',
  'Two bikes collided softly trying to dodge the pothole at MVP Double Road.',
  'Can municipal engineers check the deep crater near MVP Colony Rythu Bazaar?',
  'Loose concrete around the gaping pothole on MVP Double Road is very risky.',
  'Night riders cannot see this big pothole near MVP Rythu Bazaar because it is dark.',
  'Massive pothole right in the driving track of MVP Double Road.',
  'Severe road crater outside MVP Colony market needs hot-mix filling.',
  'Daily commuters are fed up with this giant pothole near MVP Rythu Bazaar.',
  'Road edge collapsed into a deep hole beside MVP Colony market road.',
  'Huge pot hole on MVP Double Road, tire burst happened here yesterday.',
  'Please close the hazardous open crater on MVP Double Road near the bazaar.',
  'Deep uneven hole in the asphalt right at MVP Rythu Bazaar turn.',
  'Pothole near MVP Colony Rythu Bazaar has doubled in width after last shower.',
];

// 95 genuinely varied Group B descriptions (Continuously leaking water pipeline near Gajuwaka Junction)
const GROUP_B_OPENERS = [
  'Water is leaking continuously from a broken pipe',
  'A damaged drinking water pipeline is gushing',
  'Clean municipal water has been flowing onto the road since morning',
  'The underground supply pipe appears to be burst',
  'Please stop the heavy water leakage',
  'Drinking water is getting wasted nonstop from a cracked joint',
  'There is a constant stream of leaking water pooling across the lane',
  'Main water line rupture is flooding the pavement',
  'Steady fountain of clean water shooting out of the ground',
  'Broken water valve is spilling litres of water every minute',
  'Continuous pipe burst near the kerb is soaking the whole street',
  'Leaking GVMC water pipe has left the junction completely wet',
  'Water keeps seeping out of a cracked underground main',
  'Big leak in the drinking water pipeline creating mud and puddles',
  'Huge wastage of tap water happening right now from a burst pipe',
  'Pls fix the leaking pipe urgently, water flowing non stop',
  'Pressurized water jet coming up through the cracked surface',
  'Water pipeline leak has turned the roadside into a mini stream',
  'Broken drinking water main is draining water all day long',
];

const GROUP_B_MIDDLES = [
  'near Gajuwaka Junction on NH-16 service edge.',
  'right beside Gajuwaka Junction bus bay.',
  'close to the main signal at Gajuwaka Junction.',
  'on NH-16 Gajuwaka Main Road near the junction.',
  'just past the Gajuwaka Junction crossing.',
];

const GROUP_B_TAILS = [
  '',
  ' Low water pressure is affecting nearby homes too.',
  ' Two-wheelers are slipping on the wet asphalt.',
  ' Please send the water supply maintenance crew today.',
  ' So much precious drinking water is going straight into the drain.',
  ' Shopkeepers are complaining about stagnant water outside.',
  ' Pedestrians cannot walk safely without stepping in puddles.',
  ' Kindly close the valve and repair the damaged joint.',
];

function buildGroupBDescriptions(): string[] {
  const out: string[] = [];
  let idx = 0;
  for (let o = 0; o < GROUP_B_OPENERS.length && out.length < 95; o++) {
    for (let m = 0; m < GROUP_B_MIDDLES.length && out.length < 95; m++) {
      const tail = GROUP_B_TAILS[idx % GROUP_B_TAILS.length];
      out.push(`${GROUP_B_OPENERS[o]} ${GROUP_B_MIDDLES[m]}${tail}`);
      idx++;
    }
  }
  return out;
}

// 40 genuinely varied Group C descriptions (Overflowing garbage bin near Beach Road — SAME citizen repeating)
const GROUP_C_DESCRIPTIONS: string[] = [
  'The garbage bin near Submarine Museum on Beach Road is completely overflowing.',
  'Waste bags are spilling out of the Beach Road bin onto the walking track.',
  'I reported this overflowing garbage bin on Beach Road yesterday, still not cleared.',
  'Trash has piled up around the same bin near Submarine Museum since two days ago.',
  'No sanitation truck has come to empty the overflowing bin on Beach Road yet.',
  'Following up on my earlier complaint, the garbage near Submarine Museum is worse now.',
  'Please send a cleaning team to remove the overflowing waste on Beach Road.',
  'The foul smell from the overflowing Beach Road dustbin is unbearable today.',
  'Same bin opposite Submarine Museum is still full and stray dogs are tearing bags.',
  'Still waiting for someone to collect the garbage near Beach Road promenade.',
  'This is my follow-up report — the overflowing bin on Beach Road has not been touched.',
  'Morning walkers are avoiding this stretch of Beach Road because of the rotting garbage.',
  'Plastic waste and food scraps are scattered all around the Beach Road bin again.',
  'Can someone give an update on my garbage complaint near Submarine Museum?',
  'Three days have passed and the overflowing bin on Beach Road remains uncollected.',
  'Flies and mosquitoes are swarming around the unemptied dustbin on Beach Road.',
  'Checking again: why has the Beach Road garbage bin not been cleared yet?',
  'Tourists visiting Submarine Museum are seeing heaps of trash beside the overflowing bin.',
  'Wind is blowing loose plastic from the overflowing Beach Road bin toward the sand.',
  'Another reminder that the garbage pile near Submarine Museum needs immediate pickup.',
  'The municipal bin on Beach Road is overflowing right onto the pedestrian footpath.',
  'Updating my complaint: waste heap outside Submarine Museum bin is double the size now.',
  'No action seen yet on my repeated reports about the Beach Road garbage bin.',
  'Please prioritize clearing the overflowing waste bin near Submarine Museum today.',
  'Stinking wet waste is leaking onto the Beach Road curb from that full bin.',
  'Just walked past the Beach Road bin and it is still spilling garbage everywhere.',
  'Requesting urgent status update — the same garbage bin remains completely packed.',
  'Stray cattle are eating plastic near the overflowing Submarine Museum dustbin.',
  'Why is my Beach Road sanitation complaint still unresolved after so many follow-ups?',
  'People are now dumping extra sacks right next to the already overflowing bin.',
  'Sending another complaint about the exact same overflowing garbage point on Beach Road.',
  'Evening crowd on Beach Road has to cover their noses passing Submarine Museum bin.',
  'Garbage truck skipped the overflowing bin near Submarine Museum again this morning.',
  'Still no cleanup crew at the Beach Road bin I reported earlier this week.',
  'The overflowing trash near Submarine Museum is becoming a real hygiene problem.',
  'Gentle reminder to clear the Beach Road dustbin before the weekend rush.',
  'Day after day this same bin on Beach Road sits full without pickup.',
  'Adding another note: foul liquid is pooling under the overflowing Beach Road bin.',
  'Really disappointed this overflowing garbage bin near Submarine Museum is still ignored.',
  'Final follow-up — please clear the overflowing garbage bin on Beach Road immediately.',
];

// 15 Visakhapatnam areas explicitly requested for Group D with verified coordinates & distinct streets/landmarks
interface AreaSpec {
  name: string;
  baseLat: number;
  baseLng: number;
  streets: Array<{ street: string; landmark: string; latOffset: number; lngOffset: number }>;
}

const GROUP_D_AREAS: AreaSpec[] = [
  {
    name: 'MVP Colony',
    baseLat: 17.7414,
    baseLng: 83.3387,
    streets: [
      { street: 'Sector 4 Main Road', landmark: 'AS Raja Circle', latOffset: 0.0042, lngOffset: 0.0028 },
      { street: 'Sector 9 Lane', landmark: 'Samatha College Stop', latOffset: -0.0038, lngOffset: 0.0045 },
      { street: 'Sector 11 Road', landmark: 'MVP Sector 1 Park', latOffset: 0.0061, lngOffset: -0.0032 },
      { street: 'MVP Sector 3 Cross Road', landmark: 'Tirumala Hospital Turn', latOffset: -0.0052, lngOffset: -0.0029 },
      { street: 'Ushodaya Junction Road', landmark: 'Ushodaya Supermarket', latOffset: 0.0024, lngOffset: -0.0054 },
    ],
  },
  {
    name: 'Gajuwaka',
    baseLat: 17.6989,
    baseLng: 83.2185,
    streets: [
      { street: 'BC Road', landmark: 'Old Gajuwaka Bus Stop', latOffset: 0.0046, lngOffset: -0.0041 },
      { street: 'Kanithi Road', landmark: 'CMR Central Gajuwaka', latOffset: -0.0049, lngOffset: 0.0036 },
      { street: 'Autonagar Service Road', landmark: 'Auto Nagar Gate', latOffset: 0.0063, lngOffset: 0.0052 },
      { street: 'Srinagar Gajuwaka Lane', landmark: 'High School Road Turn', latOffset: -0.0029, lngOffset: -0.0062 },
      { street: 'Sheela Nagar Link Road', landmark: 'Sheela Nagar Arch', latOffset: 0.0074, lngOffset: -0.0018 },
    ],
  },
  {
    name: 'Beach Road',
    baseLat: 17.7166,
    baseLng: 83.3302,
    streets: [
      { street: 'Pandurangapuram Road', landmark: 'Kali Temple Stop', latOffset: 0.0039, lngOffset: 0.0034 },
      { street: 'Novotel Approach Road', landmark: 'Victory at Sea Memorial', latOffset: -0.0036, lngOffset: -0.0042 },
      { street: 'Lawson Bay Beach Road', landmark: 'Lawson Bay Park Gate', latOffset: 0.0085, lngOffset: 0.0061 },
      { street: 'Kirlampudi Layout Road', landmark: 'VUDA Park South Entry', latOffset: 0.0062, lngOffset: 0.0049 },
      { street: 'Maharanipeta Coastal Lane', landmark: 'Collectorate Beach Turn', latOffset: -0.0065, lngOffset: -0.0056 },
    ],
  },
  {
    name: 'Madhurawada',
    baseLat: 17.8017,
    baseLng: 83.3533,
    streets: [
      { street: 'NH-16 Madhurawada Stretch', landmark: 'Car Shed Junction', latOffset: 0.0032, lngOffset: 0.0031 },
      { street: 'Midhilapuri VUDA Colony Road', landmark: 'Midhilapuri Circle', latOffset: -0.0041, lngOffset: 0.0048 },
      { street: 'Chandrampalem Road', landmark: 'D-Mart Madhurawada', latOffset: 0.0055, lngOffset: -0.0037 },
      { street: 'Revallapalem Link Road', landmark: 'Revallapalem Arch', latOffset: -0.0062, lngOffset: -0.0024 },
      { street: 'Paradesipalem Service Lane', landmark: 'Paradesipalem Stop', latOffset: 0.0081, lngOffset: 0.0019 },
    ],
  },
  {
    name: 'Dwaraka Nagar',
    baseLat: 17.7287,
    baseLng: 83.3086,
    streets: [
      { street: '1st Lane Dwaraka Nagar', landmark: 'RTC Complex Bus Stand', latOffset: 0.0028, lngOffset: -0.0033 },
      { street: '2nd Lane Dwaraka Nagar', landmark: 'Diamond Park Junction', latOffset: -0.0031, lngOffset: 0.0027 },
      { street: '4th Lane Commercial Road', landmark: 'Satya Sai Circle', latOffset: 0.0045, lngOffset: 0.0035 },
      { street: 'Sankaramatam Road', landmark: 'Sankaramatam Arch', latOffset: -0.0047, lngOffset: -0.0041 },
      { street: 'Asilmetta Link Road', landmark: 'Asilmetta Flyover End', latOffset: 0.0016, lngOffset: 0.0052 },
    ],
  },
  {
    name: 'Seethammadhara',
    baseLat: 17.7425,
    baseLng: 83.3124,
    streets: [
      { street: 'TPT Colony Road', landmark: 'Seethammadhara Junction', latOffset: 0.0034, lngOffset: -0.0026 },
      { street: 'Narasimha Nagar Road', landmark: 'Oxygen Towers Stop', latOffset: -0.0039, lngOffset: 0.0038 },
      { street: 'Balayya Sastry Layout Road', landmark: 'Rythu Bazaar Seethammadhara', latOffset: 0.0051, lngOffset: 0.0022 },
      { street: 'Maddilapalem Link Road', landmark: 'Maddilapalem Signal', latOffset: -0.0053, lngOffset: -0.0035 },
      { street: 'North Extension Colony Lane', landmark: 'SBI Colony Park', latOffset: 0.0021, lngOffset: -0.0057 },
    ],
  },
  {
    name: 'NAD Junction',
    baseLat: 17.7424,
    baseLng: 83.2366,
    streets: [
      { street: 'NAD Flyover Service Road', landmark: 'NAD Flyover Junction', latOffset: 0.0026, lngOffset: 0.0031 },
      { street: 'Airport Approach Road', landmark: 'Airport Entry Circle', latOffset: -0.0042, lngOffset: -0.0038 },
      { street: 'Kotha Road', landmark: 'NAD Bus Stop', latOffset: 0.0048, lngOffset: -0.0029 },
      { street: 'Butchirajupalem Link Road', landmark: 'NSTL Gate Signal', latOffset: -0.0031, lngOffset: 0.0054 },
      { street: 'Kakani Nagar Main Lane', landmark: 'Kakani Nagar Stop', latOffset: 0.0061, lngOffset: 0.0022 },
    ],
  },
  {
    name: 'Pendurthi',
    baseLat: 17.8333,
    baseLng: 83.2000,
    streets: [
      { street: 'Pendurthi Main Road', landmark: 'Pendurthi Junction', latOffset: 0.0035, lngOffset: 0.0029 },
      { street: 'BRTS Corridor Pendurthi', landmark: 'Pendurthi Railway Station', latOffset: -0.0044, lngOffset: -0.0032 },
      { street: 'Sabbavaram Road', landmark: 'Chintalagraharam Stop', latOffset: 0.0059, lngOffset: -0.0047 },
      { street: 'Vepagunta Link Road', landmark: 'Sujatha Nagar Circle', latOffset: -0.0052, lngOffset: 0.0043 },
      { street: 'Sujatha Nagar Sector Road', landmark: 'Market Yard Pendurthi', latOffset: 0.0018, lngOffset: 0.0062 },
    ],
  },
  {
    name: 'PM Palem',
    baseLat: 17.7917,
    baseLng: 83.3512,
    streets: [
      { street: 'Cricket Stadium Road', landmark: 'ACA-VDCA Cricket Stadium', latOffset: 0.0031, lngOffset: -0.0035 },
      { street: 'Kommadi Link Road', landmark: 'PM Palem Last Bus Stop', latOffset: -0.0043, lngOffset: 0.0028 },
      { street: 'Last Bus Stop Road', landmark: 'Law College Turn', latOffset: 0.0049, lngOffset: 0.0041 },
      { street: 'Srinagar PM Palem Lane', landmark: 'Sai Baba Temple PM Palem', latOffset: -0.0027, lngOffset: -0.0053 },
      { street: 'Vambay Colony Main Road', landmark: 'Vambay Colony Arch', latOffset: 0.0065, lngOffset: -0.0019 },
    ],
  },
  {
    name: 'Akkayyapalem',
    baseLat: 17.7393,
    baseLng: 83.3011,
    streets: [
      { street: '80 Feet Road', landmark: 'Akkayyapalem 80 Feet Signal', latOffset: 0.0029, lngOffset: 0.0027 },
      { street: 'Lalitha Nagar Road', landmark: 'Lalitha Nagar Circle', latOffset: -0.0036, lngOffset: -0.0031 },
      { street: 'Srinivasa Nagar Lane', landmark: 'Srinivasa Nagar Stop', latOffset: 0.0047, lngOffset: -0.0039 },
      { street: 'Port Hospital Link Road', landmark: 'Port Hospital Gate', latOffset: -0.0048, lngOffset: 0.0042 },
      { street: 'NH-16 Service Lane Akkayyapalem', landmark: 'Satyam Junction', latOffset: 0.0019, lngOffset: 0.0056 },
    ],
  },
  {
    name: 'Malkapuram',
    baseLat: 17.6880,
    baseLng: 83.2455,
    streets: [
      { street: 'Scindia Road', landmark: 'Scindia Bus Stop', latOffset: 0.0033, lngOffset: 0.0034 },
      { street: 'Sriharipuram Road', landmark: 'Sriharipuram Circle', latOffset: -0.0041, lngOffset: -0.0029 },
      { street: 'Naval Dockyard Approach', landmark: 'Coromandel Gate', latOffset: 0.0052, lngOffset: -0.0042 },
      { street: 'Malkapuram Market Road', landmark: 'Malkapuram Junction', latOffset: -0.0028, lngOffset: 0.0049 },
      { street: 'Prakash Nagar Extension', landmark: 'Prakash Nagar Park', latOffset: 0.0064, lngOffset: 0.0017 },
    ],
  },
  {
    name: 'Simhachalam',
    baseLat: 17.7742,
    baseLng: 83.2319,
    streets: [
      { street: 'Simhachalam Hill Road', landmark: 'Simhachalam Temple Arch', latOffset: 0.0038, lngOffset: -0.0033 },
      { street: 'Devasthanam Main Road', landmark: 'Pushkarini Gate', latOffset: -0.0034, lngOffset: 0.0041 },
      { street: 'Adivivaram Road', landmark: 'Adivivaram Junction', latOffset: 0.0057, lngOffset: 0.0026 },
      { street: 'Prahaladapuram Road', landmark: 'Prahaladapuram Bus Stop', latOffset: -0.0049, lngOffset: -0.0038 },
      { street: 'BRTS Simhachalam Stretch', landmark: 'BRTS Terminal Simhachalam', latOffset: 0.0022, lngOffset: 0.0059 },
    ],
  },
  {
    name: 'Bheemili',
    baseLat: 17.8846,
    baseLng: 83.4393,
    streets: [
      { street: 'Bheemili Beach Road', landmark: 'Bheemili Beach Circle', latOffset: 0.0036, lngOffset: 0.0025 },
      { street: 'Tagarapuvalasa Road', landmark: 'Tagarapuvalasa Turn', latOffset: -0.0045, lngOffset: -0.0037 },
      { street: 'Main Bazar Bheemili', landmark: 'Bheemili Clock Tower', latOffset: 0.0053, lngOffset: -0.0041 },
      { street: 'Lighthouse Road', landmark: 'Dutch Cemetery Junction', latOffset: -0.0029, lngOffset: 0.0044 },
      { street: 'Narasimha Colony Bheemili', landmark: 'Red Hills View Point', latOffset: 0.0067, lngOffset: -0.0018 },
    ],
  },
  {
    name: 'Gopalapatnam',
    baseLat: 17.7481,
    baseLng: 83.2187,
    streets: [
      { street: 'Gopalapatnam Main Road', landmark: 'Gopalapatnam Bus Depot', latOffset: 0.0031, lngOffset: -0.0032 },
      { street: 'Baji Junction Road', landmark: 'Baji Junction', latOffset: -0.0038, lngOffset: 0.0037 },
      { street: 'Kothapalem Road', landmark: 'Rythu Bazaar Gopalapatnam', latOffset: 0.0051, lngOffset: 0.0029 },
      { street: 'Simhachalam Approach Road', landmark: 'Lakshmi Narasimha Arch', latOffset: -0.0046, lngOffset: -0.0043 },
      { street: 'Vepagunta Cross Road', landmark: 'Vepagunta Stop', latOffset: 0.0064, lngOffset: -0.0019 },
    ],
  },
  {
    name: 'Siripuram',
    baseLat: 17.7231,
    baseLng: 83.3177,
    streets: [
      { street: 'Siripuram Circle Road', landmark: 'Siripuram Junction', latOffset: 0.0027, lngOffset: 0.0028 },
      { street: 'VIP Road', landmark: 'Tycoon Hotel Signal', latOffset: -0.0035, lngOffset: -0.0029 },
      { street: 'CBM Compound Road', landmark: 'CBM Compound Park', latOffset: 0.0043, lngOffset: -0.0036 },
      { street: 'Balaji Nagar Lane', landmark: 'DUTT Island Turn', latOffset: -0.0044, lngOffset: 0.0041 },
      { street: 'Uplands Approach Road', landmark: 'AU Outgate Siripuram', latOffset: 0.0019, lngOffset: 0.0051 },
    ],
  },
];

// 14 requested issue types mapped to canonical app categories, default safety/severity & varied phrasings
interface IssueTemplate {
  issueType: string;
  category: string;
  baseSeverity: number;
  safetyFlag: boolean;
  titles: string[];
  templates: string[];
}

const ISSUE_TEMPLATES: IssueTemplate[] = [
  {
    issueType: 'Potholes and damaged roads',
    category: 'Roads and potholes',
    baseSeverity: 3,
    safetyFlag: false,
    titles: ['Damaged road section', 'Deep pothole on carriageway', 'Broken asphalt patch'],
    templates: [
      'A deep pothole on {street} near {landmark} is forcing vehicles to swerve abruptly.',
      'Asphalt surface along {street} by {landmark} is cracked and uneven with loose gravel.',
      'Multiple sharp potholes developed near {landmark} on {street} slowing peak-hour traffic.',
    ],
  },
  {
    issueType: 'Water leakage',
    category: 'Water leakage',
    baseSeverity: 3,
    safetyFlag: false,
    titles: ['Pipeline water leakage', 'Burst supply joint', 'Continuous tap water leak'],
    templates: [
      'Drinking water pipe is leaking steadily beside {landmark} on {street}.',
      'Clean water has been flowing along the curb near {landmark} at {street} since morning.',
      'Damaged municipal pipeline joint wasting water outside {landmark} on {street}.',
    ],
  },
  {
    issueType: 'Drinking water shortages',
    category: 'Water leakage',
    baseSeverity: 4,
    safetyFlag: false,
    titles: ['Low drinking water supply', 'Irregular water delivery', 'Dry municipal taps'],
    templates: [
      'Households on {street} near {landmark} have received very low drinking water pressure for three days.',
      'No morning municipal water supply along {street} close to {landmark}; residents need tankers.',
      'Severely irregular tap water timing reported by families near {landmark} on {street}.',
    ],
  },
  {
    issueType: 'Garbage accumulation',
    category: 'Garbage and sanitation',
    baseSeverity: 2,
    safetyFlag: false,
    titles: ['Uncollected garbage heap', 'Roadside waste dump', 'Missed waste pickup'],
    templates: [
      'Small heap of household garbage piled up beside {landmark} on {street} awaiting pickup.',
      'Waste bags left uncollected near {landmark} along {street} are attracting stray dogs.',
      'Garbage corner close to {landmark} on {street} needs sweeping and bin clearance.',
    ],
  },
  {
    issueType: 'Blocked drainage',
    category: 'Drainage and sewage',
    baseSeverity: 3,
    safetyFlag: false,
    titles: ['Clogged stormwater drain', 'Blocked side culvert', 'Silt-choked drain'],
    templates: [
      'Stormwater drain along {street} near {landmark} is choked with plastic and silt.',
      'Blocked side gutter by {landmark} on {street} is preventing rainwater runoff.',
      'Drainage grate at {landmark} on {street} is completely clogged causing stagnant odor.',
    ],
  },
  {
    issueType: 'Sewage overflow',
    category: 'Drainage and sewage',
    baseSeverity: 4,
    safetyFlag: true,
    titles: ['Major sewage overflow', 'Raw sewage on street', 'Overflowing sewer line'],
    templates: [
      'Major sewage overflow spilling foul water onto {street} near {landmark} creating a health hazard.',
      'Sewage backflow gushing near {landmark} on {street}, pedestrians cannot cross safely.',
      'Blocked main sewer line overflowing raw wastewater along {street} close to {landmark}.',
    ],
  },
  {
    issueType: 'Streetlight failures',
    category: 'Streetlights',
    baseSeverity: 2,
    safetyFlag: false,
    titles: ['Non-working streetlight', 'Dark road stretch', 'Flickering street lamp'],
    templates: [
      'Single LED streetlight pole near {landmark} on {street} has stopped working after dusk.',
      'Two street lamps along {street} beside {landmark} are out, leaving the corner dark.',
      'Streetlight near {landmark} on {street} flickers constantly and goes off at night.',
    ],
  },
  {
    issueType: 'Damaged traffic signals',
    category: 'Electricity',
    baseSeverity: 4,
    safetyFlag: false,
    titles: ['Malfunctioning traffic signal', 'Broken signal pole', 'Signal lights blank'],
    templates: [
      'Traffic signal at {landmark} on {street} is stuck on blinking amber causing confusion.',
      'Signal pole lighting near {landmark} on {street} is damaged and completely off during rush hour.',
      'Red and green lights failing to cycle properly at {landmark} crossing on {street}.',
    ],
  },
  {
    issueType: 'Fallen trees',
    category: 'Public infrastructure',
    baseSeverity: 5,
    safetyFlag: true,
    titles: ['Fallen tree blocking road', 'Uprooted tree hazard', 'Broken heavy branch'],
    templates: [
      'Fallen tree blocking one full lane of {street} near {landmark}; urgent clearing needed.',
      'Heavy tree branch snapped and landed across {street} beside {landmark} obstructing traffic.',
      'Uprooted roadside tree leaning dangerously across {street} near {landmark}.',
    ],
  },
  {
    issueType: 'Broken footpaths',
    category: 'Public infrastructure',
    baseSeverity: 2,
    safetyFlag: false,
    titles: ['Broken footpath slabs', 'Damaged pedestrian walkway', 'Uneven pavement tiles'],
    templates: [
      'Footpath slabs are broken and dislodged along {street} near {landmark}.',
      'Pedestrians have to walk on the road because pavement tiles near {landmark} on {street} collapsed.',
      'Cracked concrete walkway and missing curb stones outside {landmark} on {street}.',
    ],
  },
  {
    issueType: 'Open manholes',
    category: 'Drainage and sewage',
    baseSeverity: 5,
    safetyFlag: true,
    titles: ['Open manhole hazard', 'Missing manhole cover', 'Broken drain cover'],
    templates: [
      'Open manhole on the busy stretch of {street} near {landmark} poses severe accident risk.',
      'Missing manhole cover right in the driving lane beside {landmark} on {street}.',
      'Broken concrete drain slab exposing a deep open manhole near {landmark} on {street}.',
    ],
  },
  {
    issueType: 'Public sanitation issues',
    category: 'Garbage and sanitation',
    baseSeverity: 3,
    safetyFlag: false,
    titles: ['Public toilet maintenance', 'Sanitation hygiene issue', 'Dirty public restroom'],
    templates: [
      'Public restroom near {landmark} on {street} lacks running water and needs deep cleaning.',
      'Poor sanitation and foul odor around the public washroom block on {street} by {landmark}.',
      'Broken doors and clogged drains reported at the community toilet near {landmark} on {street}.',
    ],
  },
  {
    issueType: 'Waterlogging',
    category: 'Drainage and sewage',
    baseSeverity: 3,
    safetyFlag: false,
    titles: ['Road waterlogging', 'Stagnant rainwater pool', 'Flooded street dip'],
    templates: [
      'Knee-deep waterlogging persists on {street} near {landmark} after light rain.',
      'Low-lying stretch of {street} beside {landmark} stays waterlogged blocking scooters.',
      'Stagnant rainwater covering the junction near {landmark} along {street} breeds mosquitoes.',
    ],
  },
  {
    issueType: 'Damaged public infrastructure',
    category: 'Public infrastructure',
    baseSeverity: 3,
    safetyFlag: false,
    titles: ['Damaged bus shelter', 'Broken road railing', 'Cracked median divider'],
    templates: [
      'Passenger shelter roof near {landmark} on {street} is rusted and partially damaged.',
      'Broken iron pedestrian railing along the divider near {landmark} on {street}.',
      'Damaged concrete median stones scattered beside {landmark} on {street}.',
    ],
  },
];

function priorityFromSeverity(severity: number, safetyFlag: boolean): 'Low' | 'Medium' | 'High' | 'Critical' {
  if (safetyFlag) return severity >= 5 ? 'Critical' : 'High';
  if (severity >= 4) return 'High';
  if (severity === 3) return 'Medium';
  return 'Low';
}

function isoHoursAgo(baseMs: number, hoursAgo: number): string {
  return new Date(baseMs - hoursAgo * 3_600_000).toISOString();
}

export function generateSampleDataset500(referenceNowMs: number = Date.now()): GeneratedSampleDataset {
  const rng = createRng(20261222);
  const names = buildUniqueNameList(500);
  const complaints: SampleComplaintRecord[] = [];
  const groundTruth: SampleGroundTruthRecord[] = [];

  // ==================== GROUP A: 50 reports, 50 UNIQUE citizens, same pothole in MVP Colony ====================
  const groupAIncId = 'GT-INC-A-MVP-POTHOLE';
  const groupALat = 17.7414;
  const groupALng = 83.3387;
  for (let i = 0; i < 50; i++) {
    const num = String(i + 1).padStart(3, '0');
    const complaintId = `SMP-A-${num}`;
    const hoursAgo = 72 - i * 1.2; // spread over last 3 days
    const submittedAt = isoHoursAgo(referenceNowMs, Math.max(0.5, hoursAgo));
    complaints.push({
      complaintId,
      citizenId: `smp-cit-a-${num}`,
      citizenName: names[i],
      title: 'Large pothole near MVP Colony Rythu Bazaar',
      description: GROUP_A_DESCRIPTIONS[i],
      category: 'Roads and potholes',
      issueType: 'Potholes and damaged roads',
      area: 'MVP Colony',
      street: 'MVP Double Road',
      landmark: 'MVP Rythu Bazaar',
      latitude: groupALat,
      longitude: groupALng,
      submittedAt,
      updatedAt: submittedAt,
      status: 'In Progress',
      priority: 'High',
      severity: 4,
      safetyFlag: false,
      isSampleData: true,
      seedBatchId: SAMPLE_SEED_BATCH_ID,
    });
    groundTruth.push({
      complaintId,
      expectedIncidentId: groupAIncId,
      sampleGroup: 'A',
      expectedDuplicateType: 'group_unique_citizens',
      expectedUniqueCitizenCount: 50,
      expectedTotalReportsInIncident: 50,
      seedBatchId: SAMPLE_SEED_BATCH_ID,
    });
  }

  // ==================== GROUP B: 95 reports, 95 UNIQUE citizens, same leaking water pipe in Gajuwaka ====================
  const groupBIncId = 'GT-INC-B-GAJUWAKA-WATER';
  const groupBLat = 17.6989;
  const groupBLng = 83.2185;
  const groupBTexts = buildGroupBDescriptions();
  for (let i = 0; i < 95; i++) {
    const num = String(i + 1).padStart(3, '0');
    const complaintId = `SMP-B-${num}`;
    const hoursAgo = 96 - i * 0.95; // spread over last 4 days
    const submittedAt = isoHoursAgo(referenceNowMs, Math.max(0.4, hoursAgo));
    complaints.push({
      complaintId,
      citizenId: `smp-cit-b-${num}`,
      citizenName: names[50 + i],
      title: 'Leaking water pipeline near Gajuwaka Junction',
      description: groupBTexts[i],
      category: 'Water leakage',
      issueType: 'Water leakage',
      area: 'Gajuwaka',
      street: 'NH-16 Gajuwaka Main Road',
      landmark: 'Gajuwaka Junction',
      latitude: groupBLat,
      longitude: groupBLng,
      submittedAt,
      updatedAt: submittedAt,
      status: 'Assigned',
      priority: 'High',
      severity: 4,
      safetyFlag: false,
      isSampleData: true,
      seedBatchId: SAMPLE_SEED_BATCH_ID,
    });
    groundTruth.push({
      complaintId,
      expectedIncidentId: groupBIncId,
      sampleGroup: 'B',
      expectedDuplicateType: 'group_unique_citizens',
      expectedUniqueCitizenCount: 95,
      expectedTotalReportsInIncident: 95,
      seedBatchId: SAMPLE_SEED_BATCH_ID,
    });
  }

  // ==================== GROUP C: 40 reports, 1 SAME citizen repeating, overflowing bin at Beach Road ====================
  const groupCIncId = 'GT-INC-C-BEACH-GARBAGE';
  const groupCLat = 17.7142;
  const groupCLng = 83.3236;
  const groupCCitizenId = 'smp-cit-c-repeat-001';
  const groupCCitizenName = names[145];
  for (let i = 0; i < 40; i++) {
    const num = String(i + 1).padStart(3, '0');
    const complaintId = `SMP-C-${num}`;
    // Spread across 5.5 days (stays inside Garbage 7-day matching window!)
    const hoursAgo = 132 - i * 3.2;
    const submittedAt = isoHoursAgo(referenceNowMs, Math.max(0.3, hoursAgo));
    complaints.push({
      complaintId,
      citizenId: groupCCitizenId,
      citizenName: groupCCitizenName,
      title: 'Overflowing garbage bin near Submarine Museum',
      description: GROUP_C_DESCRIPTIONS[i],
      category: 'Garbage and sanitation',
      issueType: 'Garbage accumulation',
      area: 'Beach Road',
      street: 'Beach Road',
      landmark: 'Submarine Museum',
      latitude: groupCLat,
      longitude: groupCLng,
      submittedAt,
      updatedAt: submittedAt,
      status: 'Under Review',
      priority: 'Medium',
      severity: 3,
      safetyFlag: false,
      isSampleData: true,
      seedBatchId: SAMPLE_SEED_BATCH_ID,
    });
    groundTruth.push({
      complaintId,
      expectedIncidentId: groupCIncId,
      sampleGroup: 'C',
      expectedDuplicateType: 'group_same_citizen_repeat',
      expectedUniqueCitizenCount: 1,
      expectedTotalReportsInIncident: 40,
      seedBatchId: SAMPLE_SEED_BATCH_ID,
    });
  }

  // ==================== GROUP D: 315 independent complaints across 15 areas & 14 issue types ====================
  // Guaranteed spatial + street separation so zero accidental false merges occur inside Group D or with A/B/C.
  const STATUS_POOL: SampleComplaintRecord['status'][] = [
    'Submitted',
    'Under Review',
    'Assigned',
    'In Progress',
    'Resolved',
  ];

  // We have 15 areas * 5 distinct streets = 75 distinct street slots.
  // Each slot hosts ~4–5 complaints of DIFFERENT categories (zero same-category collision on same street!).
  // For the few extra complaints beyond distinct categories per street, we place them >300m away along the street vector.
  const totalD = 315;
  const usedSlotCategories = new Map<string, Set<string>>();
  const slotCategoryCount = new Map<string, number>();

  for (let i = 0; i < totalD; i++) {
    const num = String(i + 1).padStart(3, '0');
    const complaintId = `SMP-D-${num}`;
    const areaIdx = i % GROUP_D_AREAS.length;
    const area = GROUP_D_AREAS[areaIdx];
    const streetIdx = Math.floor(i / GROUP_D_AREAS.length) % area.streets.length;
    const streetSpec = area.streets[streetIdx];
    const slotKey = `${area.name}|${streetSpec.street}`;

    if (!usedSlotCategories.has(slotKey)) usedSlotCategories.set(slotKey, new Set());
    const usedCats = usedSlotCategories.get(slotKey)!;

    // Pick an issue template whose canonical category hasn't been used on this street yet
    let tmplIdx = (i * 3 + Math.floor(i / 15)) % ISSUE_TEMPLATES.length;
    for (let attempt = 0; attempt < ISSUE_TEMPLATES.length; attempt++) {
      const candidate = ISSUE_TEMPLATES[(tmplIdx + attempt) % ISSUE_TEMPLATES.length];
      if (!usedCats.has(candidate.category)) {
        tmplIdx = (tmplIdx + attempt) % ISSUE_TEMPLATES.length;
        break;
      }
    }
    const tmpl = ISSUE_TEMPLATES[tmplIdx];
    const dupCatKey = `${slotKey}|${tmpl.category}`;
    const dupIdx = slotCategoryCount.get(dupCatKey) || 0;
    slotCategoryCount.set(dupCatKey, dupIdx + 1);
    usedCats.add(tmpl.category);

    // Guarantee >350m separation whenever a category ever re-appears on the same street slot
    const spreadStep = dupIdx > 0 ? 0.0038 * dupIdx : 0;
    // Slight deterministic jitter (~10-40m) to avoid stacked pins on the map
    const lat = Number((area.baseLat + streetSpec.latOffset + spreadStep + (rng() - 0.5) * 0.0005).toFixed(5));
    const lng = Number((area.baseLng + streetSpec.lngOffset + spreadStep * 0.7 + (rng() - 0.5) * 0.0005).toFixed(5));

    const titleBase = tmpl.titles[i % tmpl.titles.length];
    const descTemplate = tmpl.templates[i % tmpl.templates.length];
    const description = descTemplate
      .replace(/\{street\}/g, streetSpec.street)
      .replace(/\{landmark\}/g, streetSpec.landmark);

    const status = STATUS_POOL[i % STATUS_POOL.length];
    const priority = priorityFromSeverity(tmpl.baseSeverity, tmpl.safetyFlag);
    const hoursAgo = 10 + ((i * 1.9) % 330); // spread across last ~14 days
    const submittedAt = isoHoursAgo(referenceNowMs, hoursAgo);
    const updatedAt = status === 'Submitted' ? submittedAt : isoHoursAgo(referenceNowMs, Math.max(0.2, hoursAgo - 4));

    complaints.push({
      complaintId,
      citizenId: `smp-cit-d-${num}`,
      citizenName: names[(146 + i) % names.length] + (146 + i >= names.length ? ` ${Math.floor((146 + i) / names.length) + 1}` : ''),
      title: `${titleBase} — ${streetSpec.landmark}`,
      description,
      category: tmpl.category,
      issueType: tmpl.issueType,
      area: area.name,
      street: streetSpec.street,
      landmark: streetSpec.landmark,
      latitude: lat,
      longitude: lng,
      submittedAt,
      updatedAt,
      status,
      priority,
      severity: tmpl.baseSeverity,
      safetyFlag: tmpl.safetyFlag,
      isSampleData: true,
      seedBatchId: SAMPLE_SEED_BATCH_ID,
    });

    groundTruth.push({
      complaintId,
      expectedIncidentId: `GT-INC-D-${num}`,
      sampleGroup: 'D',
      expectedDuplicateType: 'independent',
      expectedUniqueCitizenCount: 1,
      expectedTotalReportsInIncident: 1,
      seedBatchId: SAMPLE_SEED_BATCH_ID,
    });
  }

  // Chronological order so sequential duplicate grouping replays realistic arrival times
  const gtMap = new Map(groundTruth.map((g) => [g.complaintId, g]));
  complaints.sort((a, b) => new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime());
  const orderedGroundTruth = complaints.map((c) => gtMap.get(c.complaintId)!);

  return {
    seedBatchId: SAMPLE_SEED_BATCH_ID,
    complaints,
    groundTruth: orderedGroundTruth,
    expectedSummary: {
      totalComplaints: 500,
      groupAReports: 50,
      groupBReports: 95,
      groupCReports: 40,
      groupDReports: 315,
      expectedMasterIncidents: 318,
      reportsInGroupedIncidents: 185,
      additionalReportsBeyondFirst: 182,
      uniqueCitizensGroupA: 50,
      uniqueCitizensGroupB: 95,
      uniqueCitizensGroupC: 1,
    },
  };
}
