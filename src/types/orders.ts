export type PaymentStatus = 'paid' | 'pending' | 'cancelled';
export type FulfillmentStatus = 'pending' | 'shipping' | 'delivered' | 'cancelled';

export interface OrderItem {
  sku: string;
  name: string;
  category: string;
  option?: string;
  quantity: number;
  unitPriceTHB: number;
}

export interface AdminOrder {
  id: string;
  receiptNumber: string;
  trackingCode?: string;
  orderStatusText?: string;
  orderDate: string;
  receiptDate: string;
  customerName: string;
  customerPhone: string;
  customerContact: string;
  shippingAddress: string;
  shippingMethod: string;
  paymentMethod: string;
  paymentStatus: PaymentStatus;
  fulfillmentStatus?: FulfillmentStatus;
  items: OrderItem[];
  discountTHB: number;
  discountLabel?: string;
  shippingFeeTHB: number;
  notes?: string;
  source?: string;
  slipUrl?: string;
  pdfUrl?: string;
  pdfFileName?: string;
  pdfDataUrl?: string;
  hasPdf?: boolean;
  totalAmount?: number;
  createdAt?: string;
  updatedAt?: string;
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
