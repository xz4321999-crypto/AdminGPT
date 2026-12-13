import type {AdminOrder, StoreIdentity} from '../types/orders';

export const STORE_IDENTITY: StoreIdentity = {
  name: 'GEAR PRO STORE',
  subtitle: 'ศูนย์จำหน่ายอุปกรณ์เสริมคอมพิวเตอร์และเกมมิ่งเกียร์ของแท้ประกันศูนย์ไทย',
  website: 'https://gg-six-sepia.vercel.app/',
  location: 'วิทยาลัยอาชีวศึกษาเอเซีย (ร้านอยู่ภายในโรงเรียน)',
  phones: ['02-987-6543', '089-456-7890'],
  lineId: '@gearprostore',
  email: 'support@gearprostore.ac.th',
  taxId: '0105566148921 (สำนักงานใหญ่)',
  logoPath: '/assets/aistudio/edbc2993-ced4-419f-b646-783bd12dfd73_d4b77cf1.jfif',
};

export const INITIAL_ADMIN_ORDERS: AdminOrder[] = [];

export const SAMPLE_HARDWARE_CATALOG = [
  {sku: 'GP-MS-001', name: 'Logitech G PRO X SUPERLIGHT 2', category: 'เมาส์ไร้สายเกมมิ่ง', unitPriceTHB: 5490},
  {sku: 'GP-MS-002', name: 'Razer DeathAdder V3 Pro', category: 'เมาส์ไร้สายเกมมิ่ง', unitPriceTHB: 5290},
  {sku: 'GP-MS-007', name: 'SteelSeries QcK Heavy Large', category: 'แผ่นรองเมาส์', unitPriceTHB: 1090},
  {sku: 'GP-KB-001', name: 'Keychron K2 Max QMK/VIA Wireless', category: 'คีย์บอร์ดเมคานิคอล', unitPriceTHB: 4190},
  {sku: 'GP-KB-002', name: 'SteelSeries Apex Pro Gen 3', category: 'คีย์บอร์ดเมคานิคอล', unitPriceTHB: 7990},
  {sku: 'GP-AU-002', name: 'HyperX Cloud III Wireless Headset', category: 'หูฟังเกมมิ่งไร้สาย', unitPriceTHB: 5290},
  {sku: 'GP-AU-009', name: 'HyperX QuadCast S RGB Mic', category: 'ไมโครโฟนสตูดิโอ', unitPriceTHB: 4990},
  {sku: 'GP-DK-001', name: 'BenQ ScreenBar Halo 2', category: 'อุปกรณ์จัดโต๊ะคอม', unitPriceTHB: 6290},
  {sku: 'GP-DK-004', name: 'Elgato Stream Deck MK.2', category: 'อุปกรณ์จัดโต๊ะคอม', unitPriceTHB: 5690},
  {sku: 'GP-DK-005', name: 'UGREEN Revodok 7-in-1 USB-C Hub', category: 'ฮับและสายสัญญาณ', unitPriceTHB: 1190},
];
