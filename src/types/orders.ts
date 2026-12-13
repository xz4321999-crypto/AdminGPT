export type PaymentStatus = 'paid' | 'pending' | 'cancelled';

export interface OrderItem {
  sku: string;
  name: string;
  category: string;
  quantity: number;
  unitPriceTHB: number;
}

export interface AdminOrder {
  id: string;
  receiptNumber: string;
  orderDate: string;
  receiptDate: string;
  customerName: string;
  customerPhone: string;
  customerContact: string;
  shippingAddress: string;
  shippingMethod: 'จัดส่งพัสดุ (Flash / Kerry)' | 'รับสินค้าที่หน้าร้าน (วิทยาลัยอาชีวศึกษาเอเซีย)';
  paymentMethod: 'PromptPay QR' | 'โอนผ่านธนาคารกสิกรไทย' | 'โอนผ่านธนาคารไทยพาณิชย์' | 'ชำระเงินสดหน้าร้าน';
  paymentStatus: PaymentStatus;
  items: OrderItem[];
  discountTHB: number;
  discountLabel?: string;
  shippingFeeTHB: number;
  notes?: string;
  source?: string;
}

export interface StoreIdentity {
  name: string;
  subtitle: string;
  website: string;
  location: string;
  phones: string[];
  lineId: string;
  email: string;
  taxId: string;
  logoPath: string;
}
