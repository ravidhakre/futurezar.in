import { INDIAN_STATES } from './mock/websiteData';

/**
 * FutureZar — Country-to-States / Provinces / Regions Registry
 * Covers all 45 countries supported in `src/data/countries.js`.
 */
export const STATES_BY_COUNTRY_ISO2 = {
  IN: INDIAN_STATES,
  US: [
    'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut',
    'Delaware', 'District of Columbia', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois',
    'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts',
    'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada',
    'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota',
    'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota',
    'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia',
    'Wisconsin', 'Wyoming',
  ],
  GB: [
    'England — Greater London', 'England — South East', 'England — South West',
    'England — East of England', 'England — West Midlands', 'England — East Midlands',
    'England — Yorkshire and the Humber', 'England — North West', 'England — North East',
    'Scotland', 'Wales', 'Northern Ireland',
  ],
  AE: [
    'Abu Dhabi', 'Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Ras Al Khaimah', 'Fujairah',
  ],
  CA: [
    'Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador',
    'Northwest Territories', 'Nova Scotia', 'Nunavut', 'Ontario', 'Prince Edward Island',
    'Quebec', 'Saskatchewan', 'Yukon',
  ],
  AU: [
    'Australian Capital Territory', 'New South Wales', 'Northern Territory', 'Queensland',
    'South Australia', 'Tasmania', 'Victoria', 'Western Australia',
  ],
  SG: [
    'Central Region', 'East Region', 'North Region', 'North-East Region', 'West Region',
  ],
  DE: [
    'Baden-Württemberg', 'Bavaria', 'Berlin', 'Brandenburg', 'Bremen', 'Hamburg', 'Hesse',
    'Lower Saxony', 'Mecklenburg-Vorpommern', 'North Rhine-Westphalia', 'Rhineland-Palatinate',
    'Saarland', 'Saxony', 'Saxony-Anhalt', 'Schleswig-Holstein', 'Thuringia',
  ],
  FR: [
    'Auvergne-Rhône-Alpes', 'Bourgogne-Franche-Comté', 'Brittany', 'Centre-Val de Loire',
    'Corsica', 'Grand Est', 'Hauts-de-France', 'Île-de-France', 'Normandy',
    'Nouvelle-Aquitaine', 'Occitanie', 'Pays de la Loire', 'Provence-Alpes-Côte d\'Azur',
  ],
  ES: [
    'Andalusia', 'Aragon', 'Asturias', 'Balearic Islands', 'Basque Country', 'Canary Islands',
    'Cantabria', 'Castile and León', 'Castilla-La Mancha', 'Catalonia', 'Community of Madrid',
    'Extremadura', 'Galicia', 'La Rioja', 'Navarre', 'Region of Murcia', 'Valencian Community',
  ],
  IT: [
    'Abruzzo', 'Aosta Valley', 'Apulia', 'Basilicata', 'Calabria', 'Campania',
    'Emilia-Romagna', 'Friuli-Venezia Giulia', 'Lazio', 'Liguria', 'Lombardy', 'Marche',
    'Molise', 'Piedmont', 'Sardinia', 'Sicily', 'Trentino-South Tyrol', 'Tuscany', 'Umbria',
    'Veneto',
  ],
  NL: [
    'Drenthe', 'Flevoland', 'Friesland', 'Gelderland', 'Groningen', 'Limburg',
    'North Brabant', 'North Holland', 'Overijssel', 'South Holland', 'Utrecht', 'Zeeland',
  ],
  PT: [
    'Aveiro', 'Azores', 'Beja', 'Braga', 'Bragança', 'Castelo Branco', 'Coimbra', 'Évora',
    'Faro', 'Guarda', 'Leiria', 'Lisbon', 'Madeira', 'Portalegre', 'Porto', 'Santarém',
    'Setúbal', 'Viana do Castelo', 'Vila Real', 'Viseu',
  ],
  BR: [
    'Acre', 'Alagoas', 'Amapá', 'Amazonas', 'Bahia', 'Ceará', 'Distrito Federal',
    'Espírito Santo', 'Goiás', 'Maranhão', 'Mato Grosso', 'Mato Grosso do Sul', 'Minas Gerais',
    'Pará', 'Paraíba', 'Paraná', 'Pernambuco', 'Piauí', 'Rio de Janeiro', 'Rio Grande do Norte',
    'Rio Grande do Sul', 'Rondônia', 'Roraima', 'Santa Catarina', 'São Paulo', 'Sergipe',
    'Tocantins',
  ],
  MX: [
    'Aguascalientes', 'Baja California', 'Baja California Sur', 'Campeche', 'Chiapas',
    'Chihuahua', 'Ciudad de México', 'Coahuila', 'Colima', 'Durango', 'Estado de México',
    'Guanajuato', 'Guerrero', 'Hidalgo', 'Jalisco', 'Michoacán', 'Morelos', 'Nayarit',
    'Nuevo León', 'Oaxaca', 'Puebla', 'Querétaro', 'Quintana Roo', 'San Luis Potosí',
    'Sinaloa', 'Sonora', 'Tabasco', 'Tamaulipas', 'Tlaxcala', 'Veracruz', 'Yucatán', 'Zacatecas',
  ],
  SA: [
    'Al-Bahah', 'Al-Jawf', 'Al-Qassim', 'Asir', 'Eastern Province', 'Ha\'il', 'Jazan',
    'Madinah', 'Makkah', 'Najran', 'Northern Borders', 'Riyadh', 'Tabuk',
  ],
  QA: [
    'Ad-Dawhah (Doha)', 'Al Daayen', 'Al Khor', 'Al Rayyan', 'Al Shamal', 'Al Sheehaniya',
    'Al Wakrah', 'Umm Salal',
  ],
  KW: [
    'Al Ahmadi', 'Al Asimah (Capital)', 'Al Farwaniyah', 'Al Jahra', 'Hawalli', 'Mubarak Al-Kabeer',
  ],
  OM: [
    'Ad Dakhiliyah', 'Ad Dhahirah', 'Al Batinah North', 'Al Batinah South', 'Al Buraimi',
    'Al Wusta', 'Ash Sharqiyah North', 'Ash Sharqiyah South', 'Dhofar', 'Musandam', 'Muscat',
  ],
  RU: [
    'Moscow', 'Moscow Oblast', 'Saint Petersburg', 'Leningrad Oblast', 'Krasnodar Krai',
    'Novosibirsk Oblast', 'Rostov Oblast', 'Samara Oblast', 'Sverdlovsk Oblast',
    'Tatarstan', 'Nizhny Novgorod Oblast', 'Chelyabinsk Oblast', 'Other Region',
  ],
  CN: [
    'Anhui', 'Beijing', 'Chongqing', 'Fujian', 'Gansu', 'Guangdong', 'Guangxi', 'Guizhou',
    'Hainan', 'Hebei', 'Heilongjiang', 'Henan', 'Hong Kong', 'Hubei', 'Hunan', 'Inner Mongolia',
    'Jiangsu', 'Jiangxi', 'Jilin', 'Liaoning', 'Macau', 'Ningxia', 'Qinghai', 'Shaanxi',
    'Shandong', 'Shanghai', 'Shanxi', 'Sichuan', 'Tianjin', 'Tibet', 'Xinjiang', 'Yunnan', 'Zhejiang',
  ],
  TW: [
    'Changhua', 'Chiayi', 'Hsinchu', 'Hualien', 'Kaohsiung', 'Keelung', 'Miaoli', 'Nantou',
    'New Taipei', 'Pingtung', 'Taichung', 'Tainan', 'Taipei', 'Taitung', 'Taoyuan', 'Yilan', 'Yunlin',
  ],
  JP: [
    'Aichi', 'Chiba', 'Fukuoka', 'Hiroshima', 'Hokkaido', 'Hyogo', 'Kanagawa', 'Kyoto',
    'Miyagi', 'Nagano', 'Niigata', 'Okinawa', 'Osaka', 'Saitama', 'Shizuoka', 'Tokyo', 'Other Prefecture',
  ],
  KR: [
    'Busan', 'Chungcheongbuk-do', 'Chungcheongnam-do', 'Daegu', 'Daejeon', 'Gangwon-do',
    'Gwangju', 'Gyeonggi-do', 'Gyeongsangbuk-do', 'Gyeongsangnam-do', 'Incheon', 'Jeju',
    'Jeollabuk-do', 'Jeollanam-do', 'Sejong', 'Seoul', 'Ulsan',
  ],
  TR: [
    'Adana', 'Ankara', 'Antalya', 'Bursa', 'Gaziantep', 'Istanbul', 'Izmir', 'Kayseri',
    'Kocaeli', 'Konya', 'Mersin', 'Samsun', 'Other Province',
  ],
  ID: [
    'Aceh', 'Bali', 'Banten', 'Central Java', 'Central Kalimantan', 'Central Sulawesi',
    'East Java', 'East Kalimantan', 'Jakarta', 'Lampung', 'North Sumatra', 'Riau',
    'South Kalimantan', 'South Sulawesi', 'South Sumatra', 'West Java', 'West Sumatra',
    'Yogyakarta', 'Other Province',
  ],
  TH: [
    'Bangkok', 'Chiang Mai', 'Chiang Rai', 'Chonburi', 'Khon Kaen', 'Nakhon Ratchasima',
    'Nonthaburi', 'Pathum Thani', 'Phuket', 'Rayong', 'Samut Prakan', 'Songkhla',
    'Surat Thani', 'Udon Thani', 'Other Province',
  ],
  VN: [
    'Bình Dương', 'Cần Thơ', 'Đà Nẵng', 'Đồng Nai', 'Hải Phòng', 'Hanoi', 'Ho Chi Minh City',
    'Khánh Hòa', 'Nghệ An', 'Quảng Ninh', 'Thanh Hóa', 'Thừa Thiên Huế', 'Other Province',
  ],
  MY: [
    'Johor', 'Kedah', 'Kelantan', 'Kuala Lumpur', 'Labuan', 'Malacca', 'Negeri Sembilan',
    'Pahang', 'Penang', 'Perak', 'Perlis', 'Putrajaya', 'Sabah', 'Sarawak', 'Selangor', 'Terengganu',
  ],
  PH: [
    'Bangsamoro (BARMM)', 'Bicol Region', 'Cagayan Valley', 'CALABARZON', 'Caraga',
    'Central Luzon', 'Central Visayas', 'Cordillera (CAR)', 'Davao Region', 'Eastern Visayas',
    'Ilocos Region', 'Metro Manila (NCR)', 'MIMAROPA', 'Northern Mindanao', 'SOCCSKSARGEN',
    'Western Visayas', 'Zamboanga Peninsula',
  ],
  BD: [
    'Barishal', 'Chattogram', 'Dhaka', 'Khulna', 'Mymensingh', 'Rajshahi', 'Rangpur', 'Sylhet',
  ],
  NP: [
    'Bagmati Province', 'Gandaki Province', 'Karnali Province', 'Koshi Province',
    'Lumbini Province', 'Madhesh Province', 'Sudurpashchim Province',
  ],
  LK: [
    'Central Province', 'Eastern Province', 'North Central Province', 'North Western Province',
    'Northern Province', 'Sabaragamuwa Province', 'Southern Province', 'Uva Province', 'Western Province',
  ],
  PK: [
    'Azad Jammu and Kashmir', 'Balochistan', 'Gilgit-Baltistan', 'Islamabad Capital Territory',
    'Khyber Pakhtunkhwa', 'Punjab', 'Sindh',
  ],
  ZA: [
    'Eastern Cape', 'Free State', 'Gauteng', 'KwaZulu-Natal', 'Limpopo', 'Mpumalanga',
    'North West', 'Northern Cape', 'Western Cape',
  ],
  NG: [
    'Abia', 'Abuja (FCT)', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue',
    'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'Gombe', 'Imo',
    'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa',
    'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara',
  ],
  KE: [
    'Kiambu', 'Kilifi', 'Kisumu', 'Machakos', 'Meru', 'Mombasa', 'Nairobi', 'Nakuru',
    'Nyeri', 'Uasin Gishu', 'Other County',
  ],
  EG: [
    'Alexandria', 'Aswan', 'Asyut', 'Beheira', 'Cairo', 'Dakahlia', 'Gharbia', 'Giza',
    'Ismailia', 'Luxor', 'Monufia', 'Port Said', 'Qalyubia', 'Red Sea', 'Sharqia', 'Suez', 'Other Governorate',
  ],
  IE: [
    'Connacht', 'Leinster (incl. Dublin)', 'Munster', 'Ulster',
  ],
  NZ: [
    'Auckland', 'Bay of Plenty', 'Canterbury', 'Gisborne', 'Hawke\'s Bay', 'Manawatū-Whanganui',
    'Marlborough', 'Nelson', 'Northland', 'Otago', 'Southland', 'Taranaki', 'Tasman',
    'Waikato', 'Wellington', 'West Coast',
  ],
  CH: [
    'Aargau', 'Basel-Stadt', 'Bern', 'Fribourg', 'Geneva', 'Graubünden', 'Lucerne',
    'St. Gallen', 'Ticino', 'Valais', 'Vaud', 'Zug', 'Zurich', 'Other Canton',
  ],
  SE: [
    'Blekinge', 'Dalarna', 'Gävleborg', 'Gotland', 'Halland', 'Jämtland', 'Jönköping',
    'Kalmar', 'Kronoberg', 'Norrbotten', 'Örebro', 'Östergötland', 'Skåne', 'Södermanland',
    'Stockholm', 'Uppsala', 'Värmland', 'Västerbotten', 'Västernorrland', 'Västmanland', 'Västra Götaland',
  ],
  PL: [
    'Greater Poland', 'Kuyavian-Pomeranian', 'Lesser Poland', 'Łódź', 'Lower Silesian',
    'Lublin', 'Lubusz', 'Masovian (Warsaw)', 'Opole', 'Podkarpackie', 'Podlaskie',
    'Pomeranian', 'Silesian', 'Świętokrzyskie', 'Warmian-Masurian', 'West Pomeranian',
  ],
  AR: [
    'Autonomous City of Buenos Aires', 'Buenos Aires Province', 'Córdoba', 'Corrientes',
    'Entre Ríos', 'Mendoza', 'Misiones', 'Neuquén', 'Río Negro', 'Salta', 'San Juan',
    'Santa Fe', 'Tucumán', 'Other Province',
  ],
  CO: [
    'Antioquia', 'Atlántico', 'Bogotá D.C.', 'Bolívar', 'Boyacá', 'Caldas', 'Cundinamarca',
    'Huila', 'Magdalena', 'Meta', 'Nariño', 'Norte de Santander', 'Risaralda', 'Santander',
    'Tolima', 'Valle del Cauca', 'Other Department',
  ],
};

export const OTHER_STATE_OPTION = 'Other (Enter Manually)';

export function getStatesForCountry(iso2 = 'IN') {
  const code = String(iso2 || 'IN').trim().toUpperCase();
  const base = STATES_BY_COUNTRY_ISO2[code] || [];
  if (base.length === 0) return [];
  const cleaned = base.filter((item) => !/^Other\b/i.test(String(item || '').trim()));
  return [...cleaned, OTHER_STATE_OPTION];
}
