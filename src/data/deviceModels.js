/**
 * FutureZar Recording Device Catalog
 * Comprehensive, locally searchable smartphone database for Candidate Registration.
 * Structured for easy expansion and clean Phase 2 backend synchronization.
 */

export const OTHER_ANDROID_BRAND = 'Other Android Brand';
export const OTHER_IPHONE_MODEL = 'Other iPhone Model';

export const ANDROID_BRANDS = [
  'Samsung',
  'Google Pixel',
  'OnePlus',
  'Xiaomi',
  'Redmi',
  'POCO',
  'OPPO',
  'Vivo',
  'Realme',
  'Motorola',
  'Nothing',
  OTHER_ANDROID_BRAND,
];

export const ANDROID_DEVICE_MODELS = {
  Samsung: [
    // Galaxy S Series
    'Samsung Galaxy S26 Ultra',
    'Samsung Galaxy S26+',
    'Samsung Galaxy S26',
    'Samsung Galaxy S25 Ultra',
    'Samsung Galaxy S25+',
    'Samsung Galaxy S25',
    'Samsung Galaxy S24 Ultra',
    'Samsung Galaxy S24+',
    'Samsung Galaxy S24',
    'Samsung Galaxy S24 FE',
    'Samsung Galaxy S23 Ultra',
    'Samsung Galaxy S23+',
    'Samsung Galaxy S23',
    'Samsung Galaxy S23 FE',
    'Samsung Galaxy S22 Ultra',
    'Samsung Galaxy S22+',
    'Samsung Galaxy S22',
    'Samsung Galaxy S21 Ultra 5G',
    'Samsung Galaxy S21+ 5G',
    'Samsung Galaxy S21 5G',
    'Samsung Galaxy S21 FE 5G',
    'Samsung Galaxy S20 FE 5G',
    // Galaxy A Series
    'Samsung Galaxy A56 5G',
    'Samsung Galaxy A55 5G',
    'Samsung Galaxy A54 5G',
    'Samsung Galaxy A53 5G',
    'Samsung Galaxy A52s 5G',
    'Samsung Galaxy A36 5G',
    'Samsung Galaxy A35 5G',
    'Samsung Galaxy A34 5G',
    'Samsung Galaxy A33 5G',
    'Samsung Galaxy A26 5G',
    'Samsung Galaxy A25 5G',
    'Samsung Galaxy A24',
    'Samsung Galaxy A23 5G',
    'Samsung Galaxy A16 5G',
    'Samsung Galaxy A15 5G',
    'Samsung Galaxy A14 5G',
    'Samsung Galaxy A06',
    'Samsung Galaxy A05s',
    // Galaxy M Series
    'Samsung Galaxy M55 5G',
    'Samsung Galaxy M54 5G',
    'Samsung Galaxy M53 5G',
    'Samsung Galaxy M35 5G',
    'Samsung Galaxy M34 5G',
    'Samsung Galaxy M33 5G',
    'Samsung Galaxy M15 5G',
    'Samsung Galaxy M14 5G',
    'Samsung Galaxy M05',
    // Galaxy F Series
    'Samsung Galaxy F55 5G',
    'Samsung Galaxy F54 5G',
    'Samsung Galaxy F34 5G',
    'Samsung Galaxy F23 5G',
    'Samsung Galaxy F15 5G',
    'Samsung Galaxy F14 5G',
    'Samsung Galaxy F05',
    // Galaxy Z Fold Series
    'Samsung Galaxy Z Fold 7',
    'Samsung Galaxy Z Fold 6',
    'Samsung Galaxy Z Fold 5',
    'Samsung Galaxy Z Fold 4',
    'Samsung Galaxy Z Fold 3',
    // Galaxy Z Flip Series
    'Samsung Galaxy Z Flip 7',
    'Samsung Galaxy Z Flip 6',
    'Samsung Galaxy Z Flip 5',
    'Samsung Galaxy Z Flip 4',
    'Samsung Galaxy Z Flip 3',
    'Other Samsung Model',
  ],

  'Google Pixel': [
    // Pixel 10 Series
    'Google Pixel 10 Pro Fold',
    'Google Pixel 10 Pro XL',
    'Google Pixel 10 Pro',
    'Google Pixel 10',
    'Google Pixel 10a',
    // Pixel 9 Series
    'Google Pixel 9 Pro Fold',
    'Google Pixel 9 Pro XL',
    'Google Pixel 9 Pro',
    'Google Pixel 9',
    'Google Pixel 9a',
    // Pixel 8 Series
    'Google Pixel 8 Pro',
    'Google Pixel 8',
    'Google Pixel 8a',
    // Pixel 7 Series
    'Google Pixel 7 Pro',
    'Google Pixel 7',
    'Google Pixel 7a',
    // Pixel 6 Series
    'Google Pixel 6 Pro',
    'Google Pixel 6',
    'Google Pixel 6a',
    'Other Google Pixel Model',
  ],

  OnePlus: [
    // Number Series
    'OnePlus 15',
    'OnePlus 13',
    'OnePlus 12',
    'OnePlus 11',
    'OnePlus 10 Pro',
    'OnePlus 10T',
    'OnePlus 9 Pro',
    'OnePlus 9',
    'OnePlus 8T',
    'OnePlus 8 Pro',
    'OnePlus 8',
    // R Series
    'OnePlus 13R',
    'OnePlus 12R',
    'OnePlus 11R',
    'OnePlus 10R',
    'OnePlus 9RT',
    'OnePlus 9R',
    // Nord Series
    'OnePlus Nord 5',
    'OnePlus Nord 4',
    'OnePlus Nord 3 5G',
    'OnePlus Nord 2T 5G',
    'OnePlus Nord 2 5G',
    'OnePlus Nord',
    // Nord CE Series
    'OnePlus Nord CE 4 5G',
    'OnePlus Nord CE 4 Lite 5G',
    'OnePlus Nord CE 3 5G',
    'OnePlus Nord CE 3 Lite 5G',
    'OnePlus Nord CE 2 5G',
    'OnePlus Nord CE 2 Lite 5G',
    'OnePlus Nord CE 5G',
    'Other OnePlus Model',
  ],

  Xiaomi: [
    // Xiaomi Numbered Series
    'Xiaomi 15 Ultra',
    'Xiaomi 15 Pro',
    'Xiaomi 15',
    'Xiaomi 14 Ultra',
    'Xiaomi 14 Pro',
    'Xiaomi 14',
    'Xiaomi 13 Ultra',
    'Xiaomi 13 Pro',
    'Xiaomi 13',
    'Xiaomi 12 Pro',
    'Xiaomi 12',
    'Xiaomi 11 Ultra',
    'Xiaomi 11X Pro',
    'Xiaomi 11X',
    'Xiaomi 11i HyperCharge 5G',
    // Xiaomi T Series
    'Xiaomi 14T Pro',
    'Xiaomi 14T',
    'Xiaomi 13T Pro',
    'Xiaomi 13T',
    'Xiaomi 12T Pro',
    'Xiaomi 12T',
    'Xiaomi 11T Pro',
    'Xiaomi 11T',
    // Xiaomi Civi Series
    'Xiaomi 14 Civi',
    'Xiaomi Civi 4 Pro',
    'Xiaomi Civi 3',
    'Xiaomi Civi 2',
    'Xiaomi Civi 1S',
    'Other Xiaomi Model',
  ],

  Redmi: [
    // Redmi Note Series
    'Redmi Note 14 Pro+ 5G',
    'Redmi Note 14 Pro 5G',
    'Redmi Note 14 Pro',
    'Redmi Note 14 5G',
    'Redmi Note 14',
    'Redmi Note 13 Pro+ 5G',
    'Redmi Note 13 Pro 5G',
    'Redmi Note 13 5G',
    'Redmi Note 13',
    'Redmi Note 12 Pro+ 5G',
    'Redmi Note 12 Pro 5G',
    'Redmi Note 12 5G',
    'Redmi Note 12',
    'Redmi Note 11 Pro+ 5G',
    'Redmi Note 11 Pro',
    'Redmi Note 11S',
    'Redmi Note 11',
    'Redmi Note 10 Pro Max',
    'Redmi Note 10 Pro',
    'Redmi Note 10S',
    'Redmi Note 10',
    // Redmi Numbered Series
    'Redmi 14C 5G',
    'Redmi 14C',
    'Redmi 13 5G',
    'Redmi 13C 5G',
    'Redmi 13C',
    'Redmi 12 5G',
    'Redmi 12',
    'Redmi 12C',
    'Redmi 11 Prime 5G',
    'Redmi 10 Prime',
    'Redmi 10',
    // Redmi A Series
    'Redmi A4 5G',
    'Redmi A3x',
    'Redmi A3',
    'Redmi A2+',
    'Redmi A2',
    'Redmi A1',
    'Other Redmi Model',
  ],

  POCO: [
    // POCO F Series
    'POCO F7 Ultra',
    'POCO F7 Pro',
    'POCO F7',
    'POCO F6',
    'POCO F5',
    'POCO F4',
    'POCO F3 GT',
    // POCO X Series
    'POCO X7 Pro',
    'POCO X7',
    'POCO X6 Pro',
    'POCO X6',
    'POCO X6 Neo',
    'POCO X5 Pro 5G',
    'POCO X5 5G',
    'POCO X4 Pro 5G',
    // POCO M Series
    'POCO M7 Pro 5G',
    'POCO M6 Plus 5G',
    'POCO M6 Pro 5G',
    'POCO M6 5G',
    'POCO M5',
    'POCO M4 Pro 5G',
    'POCO M4 Pro',
    // POCO C Series
    'POCO C75 5G',
    'POCO C65',
    'POCO C61',
    'POCO C55',
    'POCO C51',
    'Other POCO Model',
  ],

  OPPO: [
    // Find Series
    'OPPO Find X8 Pro',
    'OPPO Find X8',
    'OPPO Find N3 Flip',
    'OPPO Find N2 Flip',
    'OPPO Find X7 Ultra',
    'OPPO Find X6 Pro',
    'OPPO Find X5 Pro',
    // Reno Series
    'OPPO Reno 13 Pro 5G',
    'OPPO Reno 13 5G',
    'OPPO Reno 12 Pro 5G',
    'OPPO Reno 12 5G',
    'OPPO Reno 11 Pro 5G',
    'OPPO Reno 11 5G',
    'OPPO Reno 10 Pro+ 5G',
    'OPPO Reno 10 Pro 5G',
    'OPPO Reno 10 5G',
    'OPPO Reno 8T 5G',
    'OPPO Reno 8 Pro 5G',
    'OPPO Reno 8 5G',
    // A Series
    'OPPO A3 Pro 5G',
    'OPPO A3x 5G',
    'OPPO A79 5G',
    'OPPO A78 5G',
    'OPPO A59 5G',
    'OPPO A58',
    'OPPO A38',
    'OPPO A18',
    // K Series
    'OPPO K12x 5G',
    'OPPO K11x',
    'OPPO K10 5G',
    'OPPO K10',
    'Other OPPO Model',
  ],

  Vivo: [
    // X Series
    'Vivo X200 Pro',
    'Vivo X200',
    'Vivo X Fold3 Pro',
    'Vivo X100 Pro',
    'Vivo X100',
    'Vivo X90 Pro',
    'Vivo X90',
    'Vivo X80 Pro',
    'Vivo X80',
    // V Series
    'Vivo V50',
    'Vivo V40 Pro',
    'Vivo V40',
    'Vivo V40e',
    'Vivo V30 Pro',
    'Vivo V30',
    'Vivo V30e',
    'Vivo V29 Pro',
    'Vivo V29',
    'Vivo V29e',
    'Vivo V27 Pro',
    'Vivo V27',
    // Y Series
    'Vivo Y300 5G',
    'Vivo Y200 Pro 5G',
    'Vivo Y200e 5G',
    'Vivo Y200 5G',
    'Vivo Y58 5G',
    'Vivo Y28s 5G',
    'Vivo Y28 5G',
    'Vivo Y18',
    'Vivo Y17s',
    // T Series
    'Vivo T3 Ultra',
    'Vivo T3 Pro 5G',
    'Vivo T3 5G',
    'Vivo T3x 5G',
    'Vivo T3 Lite 5G',
    'Vivo T2 Pro 5G',
    'Vivo T2 5G',
    'Vivo T2x 5G',
    'Vivo T1 5G',
    'Other Vivo Model',
  ],

  Realme: [
    // GT Series
    'Realme GT 7 Pro',
    'Realme GT 6',
    'Realme GT 6T',
    'Realme GT 2 Pro',
    'Realme GT Neo 3',
    'Realme GT Master Edition',
    // Number Series
    'Realme 14 Pro+ 5G',
    'Realme 14 Pro 5G',
    'Realme 13 Pro+ 5G',
    'Realme 13 Pro 5G',
    'Realme 13+ 5G',
    'Realme 13 5G',
    'Realme 12 Pro+ 5G',
    'Realme 12 Pro 5G',
    'Realme 12+ 5G',
    'Realme 12 5G',
    'Realme 12x 5G',
    'Realme 11 Pro+ 5G',
    'Realme 11 Pro 5G',
    'Realme 11 5G',
    'Realme 10 Pro+ 5G',
    'Realme 10 Pro 5G',
    // Narzo Series
    'Realme Narzo 70 Turbo 5G',
    'Realme Narzo 70 Pro 5G',
    'Realme Narzo 70 5G',
    'Realme Narzo 70x 5G',
    'Realme Narzo N65 5G',
    'Realme Narzo N63',
    'Realme Narzo 60 Pro 5G',
    'Realme Narzo 60 5G',
    'Realme Narzo 60x 5G',
    'Realme Narzo N55',
    // C Series
    'Realme C67 5G',
    'Realme C65 5G',
    'Realme C63 5G',
    'Realme C61',
    'Realme C55',
    'Realme C53',
    'Realme C51',
    'Other Realme Model',
  ],

  Motorola: [
    // Edge Series
    'Motorola Edge 50 Ultra',
    'Motorola Edge 50 Pro',
    'Motorola Edge 50 Fusion',
    'Motorola Edge 50 Neo',
    'Motorola Edge 50',
    'Motorola Edge 40 Pro',
    'Motorola Edge 40',
    'Motorola Edge 40 Neo',
    'Motorola Edge 30 Ultra',
    'Motorola Edge 30 Pro',
    'Motorola Edge 30 Fusion',
    // Razr Series
    'Motorola Razr 50 Ultra',
    'Motorola Razr 50',
    'Motorola Razr 40 Ultra',
    'Motorola Razr 40',
    // Moto G Series
    'Moto G85 5G',
    'Moto G84 5G',
    'Moto G64 5G',
    'Moto G54 5G',
    'Moto G45 5G',
    'Moto G35 5G',
    'Moto G34 5G',
    'Moto G24 Power',
    'Moto G14',
    // Moto E Series
    'Moto E14',
    'Moto E13',
    'Moto E32',
    'Moto E22s',
    'Other Motorola Model',
  ],

  Nothing: [
    // Nothing Phone Series
    'Nothing Phone (3)',
    'Nothing Phone (3a) Pro',
    'Nothing Phone (3a)',
    'Nothing Phone (2a) Plus',
    'Nothing Phone (2a)',
    'Nothing Phone (2)',
    'Nothing Phone (1)',
    // CMF Phone Series
    'CMF Phone 2 Pro',
    'CMF Phone 1',
    'Other Nothing Model',
  ],
};

export const IPHONE_MODELS = [
  // iPhone 17 Series
  'iPhone 17 Pro Max',
  'iPhone 17 Pro',
  'iPhone 17 Air',
  'iPhone 17',
  // iPhone 16 Series
  'iPhone 16 Pro Max',
  'iPhone 16 Pro',
  'iPhone 16 Plus',
  'iPhone 16',
  'iPhone 16e',
  // iPhone 15 Series
  'iPhone 15 Pro Max',
  'iPhone 15 Pro',
  'iPhone 15 Plus',
  'iPhone 15',
  // iPhone 14 Series
  'iPhone 14 Pro Max',
  'iPhone 14 Pro',
  'iPhone 14 Plus',
  'iPhone 14',
  // iPhone 13 Series
  'iPhone 13 Pro Max',
  'iPhone 13 Pro',
  'iPhone 13',
  'iPhone 13 mini',
  'iPhone SE (3rd generation)',
  // iPhone 12 Series
  'iPhone 12 Pro Max',
  'iPhone 12 Pro',
  'iPhone 12',
  'iPhone 12 mini',
  'iPhone SE (2nd generation)',
  // iPhone 11 Series
  'iPhone 11 Pro Max',
  'iPhone 11 Pro',
  'iPhone 11',
  // iPhone X / XS / XR Series
  'iPhone XS Max',
  'iPhone XS',
  'iPhone XR',
  'iPhone X',
  // iPhone 8 & 7 Series
  'iPhone 8 Plus',
  'iPhone 8',
  'iPhone 7 Plus',
  'iPhone 7',
  'iPhone SE (1st generation)',
  // iPhone 6 Series
  'iPhone 6s Plus',
  'iPhone 6s',
  'iPhone 6 Plus',
  'iPhone 6',
  OTHER_IPHONE_MODEL,
];

export function getModelsForBrand(brand) {
  if (!brand || brand === OTHER_ANDROID_BRAND) return [];
  if (brand === 'Apple') return IPHONE_MODELS;
  return ANDROID_DEVICE_MODELS[brand] || [];
}

export function isOtherModelOption(model = '') {
  return typeof model === 'string' && model.toLowerCase().startsWith('other ');
}

export const OTHER_DEVICE_OPTION_ID = 'other_device';
export const INDUSTRY_OTHER_VALUE = 'Other';

/**
 * Multi-select recording equipment options when candidate selects primary category "Other".
 * Preserves full backward compatibility with legacy Smartphone (Android/iPhone) records.
 */
export const OTHER_RECORDING_EQUIPMENT_OPTIONS = [
  {
    id: 'gopro_action_camera',
    label: 'GoPro Action Camera',
    description: 'Portable action camera for dynamic video capture.',
    iconKey: 'video',
  },
  {
    id: 'smart_glasses',
    label: 'Smart Glasses',
    description: 'Ray-Ban Meta, Apple Vision Pro or similar AR glasses.',
    iconKey: 'glasses',
  },
  {
    id: 'macbook',
    label: 'MacBook',
    description: 'Apple MacBook with integrated camera and microphone.',
    iconKey: 'laptop',
  },
  {
    id: 'high_quality_microphone',
    label: 'High-Quality Microphone',
    description: 'Blue Yeti, Shure, Rode or similar professional microphone.',
    iconKey: 'mic',
  },
  {
    id: 'dslr_mirrorless_camera',
    label: 'DSLR or Mirrorless Camera',
    description: 'Professional camera for high-resolution video.',
    iconKey: 'camera',
  },
  {
    id: 'high_quality_webcam',
    label: 'High-Quality Webcam',
    description: '1080p or better resolution webcam.',
    iconKey: 'webcam',
  },
  {
    id: 'tablet',
    label: 'Tablet',
    description: 'iPad, Android tablet or similar device.',
    iconKey: 'tablet',
  },
  {
    id: 'laptop_builtin_camera',
    label: 'Windows Laptop with Built-in Camera',
    description: 'Windows laptop with integrated camera and microphone.',
    iconKey: 'laptop',
  },
  {
    id: OTHER_DEVICE_OPTION_ID,
    label: 'Other Device',
    description: 'Specify any other recording hardware you own.',
    iconKey: 'plus',
  },
];

export const OTHER_EQUIPMENT_BY_ID = {
  ...Object.fromEntries(OTHER_RECORDING_EQUIPMENT_OPTIONS.map((item) => [item.id, item])),
  // Legacy fallback for previously saved profiles
  smartphone_other: {
    id: 'smartphone_other',
    label: 'Smartphone (2021 or later model with high-quality camera)',
    iconKey: 'smartphone',
  },
};

/**
 * Backward-compatible formatter for Candidate Profile, Step 4 Review, and Admin Panel.
 * Handles both legacy `{ deviceType: 'Android', brand, model }` and new `{ deviceCategory: 'Smartphone' | 'Other', ... }` schemas.
 */
export function formatCandidateDeviceSummary(recordingDevice) {
  if (!recordingDevice || typeof recordingDevice !== 'object') return 'Not specified';

  const category =
    recordingDevice.deviceCategory ||
    (recordingDevice.deviceType === 'Other' ? 'Other' : recordingDevice.deviceType ? 'Smartphone' : '');

  if (category === 'Other') {
    const selectedIds = Array.isArray(recordingDevice.otherEquipment)
      ? recordingDevice.otherEquipment
      : [];
    const customName = String(
      recordingDevice.customDeviceName || recordingDevice.customModel || ''
    ).trim();
    const labels = selectedIds
      .map((id) => {
        if (id === OTHER_DEVICE_OPTION_ID && customName) {
          return `Other Device (${customName})`;
        }
        return OTHER_EQUIPMENT_BY_ID[id]?.label || id;
      })
      .filter(Boolean);
    if (labels.length > 0) return `Other Equipment: ${labels.join(', ')}`;
    if (customName) return `Other Equipment: ${customName}`;
    return 'Other Equipment';
  }

  const os = recordingDevice.deviceType || '';
  const brand = recordingDevice.brand || (os === 'iPhone' ? 'Apple' : '');
  const model = recordingDevice.customModel || recordingDevice.model || '';
  const parts = [os, brand && brand !== os ? brand : '', model].filter(Boolean);
  return parts.length > 0 ? parts.join(' — ') : 'Not specified';
}

export function formatCandidateIndustryDisplay(record = {}) {
  const industry = String(record?.preferredIndustry || '').trim();
  const custom = String(record?.customIndustry || '').trim();
  if (!industry) return '—';
  if (industry === INDUSTRY_OTHER_VALUE && custom) {
    return `Other — ${custom}`;
  }
  return industry;
}
