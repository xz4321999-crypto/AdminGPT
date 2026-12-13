import {useState, type FormEvent} from 'react';
import {Plus, X} from 'lucide-react';
import {SAMPLE_HARDWARE_CATALOG} from '../data/orders';
import type {AdminOrder, OrderItem, PaymentStatus} from '../types/orders';

interface CreateOrderModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreateOrder: (order: AdminOrder) => void;
  nextSequenceNumber: number;
}

export function CreateOrderModal({
  isOpen,
  onClose,
  onCreateOrder,
  nextSequenceNumber,
}: CreateOrderModalProps) {
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerContact, setCustomerContact] = useState('');
  const [shippingMethod, setShippingMethod] = useState<AdminOrder['shippingMethod']>(
    'รับสินค้าที่หน้าร้าน (วิทยาลัยอาชีวศึกษาเอเซีย)',
  );
  const [shippingAddress, setShippingAddress] = useState('วิทยาลัยอาชีวศึกษาเอเซีย');
  const [paymentMethod, setPaymentMethod] = useState<AdminOrder['paymentMethod']>('PromptPay QR');
  const [paymentStatus, setPaymentStatus] = useState<PaymentStatus>('paid');
  const [discountTHB, setDiscountTHB] = useState(0);
  const [selectedCatalogSku, setSelectedCatalogSku] = useState(SAMPLE_HARDWARE_CATALOG[0].sku);
  const [items, setItems] = useState<OrderItem[]>([
    {...SAMPLE_HARDWARE_CATALOG[0], quantity: 1},
  ]);

  if (!isOpen) return null;

  const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPriceTHB, 0);
  const afterDiscount = Math.max(0, subtotal - discountTHB);
  const shippingFee =
    shippingMethod.includes('รับสินค้าที่หน้าร้าน') || afterDiscount >= 2500 ? 0 : 50;
  const grandTotal = afterDiscount + shippingFee;

  const handleAddItem = () => {
    const product = SAMPLE_HARDWARE_CATALOG.find((p) => p.sku === selectedCatalogSku);
    if (!product) return;
    setItems((prev) => {
      const existing = prev.find((i) => i.sku === product.sku);
      if (existing) {
        return prev.map((i) => (i.sku === product.sku ? {...i, quantity: i.quantity + 1} : i));
      }
      return [...prev, {...product, quantity: 1}];
    });
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!customerName.trim() || items.length === 0) return;

    const now = new Date();
    const orderNumber = `ORD-2026-${1000 + nextSequenceNumber}`;
    const receiptNumber = `RCP-2026-0${nextSequenceNumber}`;
    const formattedDate = now.toLocaleDateString('th-TH', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const fullReceiptDate = now.toLocaleDateString('th-TH', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    const timeStr = now.toLocaleTimeString('th-TH', {hour: '2-digit', minute: '2-digit'});

    const newOrder: AdminOrder = {
      id: orderNumber,
      receiptNumber,
      orderDate: `${formattedDate} · ${timeStr}`,
      receiptDate: fullReceiptDate,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim() || '08X-XXX-XXXX',
      customerContact: customerContact.trim() || '-',
      shippingAddress: shippingAddress.trim() || 'วิทยาลัยอาชีวศึกษาเอเซีย',
      shippingMethod,
      paymentMethod,
      paymentStatus,
      items,
      discountTHB: Number(discountTHB) || 0,
      discountLabel: discountTHB > 0 ? 'ส่วนลดพิเศษหน้าร้าน' : undefined,
      shippingFeeTHB: shippingFee,
      notes: 'สร้างรายการจากระบบผู้ดูแลร้าน GEAR PRO STORE',
    };

    onCreateOrder(newOrder);
    setCustomerName('');
    setCustomerPhone('');
    setCustomerContact('');
    setDiscountTHB(0);
    onClose();
  };

  return (
    <div className="no-print fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-2xl rounded-xl bg-[#091522] border border-[#f0b940]/60 shadow-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 bg-[#132942] border-b border-[#f0b940]/35 flex items-center justify-between">
          <h2 className="text-base sm:text-lg font-bold text-white">
            สร้างคำสั่งซื้อใหม่เพื่อออกใบเสร็จรับเงิน
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-[#CBD5E1] hover:text-white hover:bg-[#091522] cursor-pointer"
            aria-label="ปิดหน้าต่างสร้างคำสั่งซื้อ"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">ชื่อลูกค้า / หน่วยงาน *</label>
              <input
                type="text"
                required
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="เช่น คุณธนากร มั่นคง"
                className="w-full px-3.5 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-sm text-white placeholder-[#CBD5E1]/50 focus:outline-none focus:border-[#00e5ff]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">เบอร์โทรศัพท์</label>
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="089-XXX-XXXX"
                className="w-full px-3.5 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-sm text-white placeholder-[#CBD5E1]/50 focus:outline-none focus:border-[#00e5ff]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">รูปแบบการจัดส่ง</label>
              <select
                value={shippingMethod}
                onChange={(e) => {
                  const val = e.target.value as AdminOrder['shippingMethod'];
                  setShippingMethod(val);
                  if (val.includes('รับสินค้าที่หน้าร้าน')) {
                    setShippingAddress('วิทยาลัยอาชีวศึกษาเอเซีย (ร้านอยู่ภายในโรงเรียน)');
                  } else if (shippingAddress.includes('วิทยาลัยอาชีวศึกษาเอเซีย')) {
                    setShippingAddress('');
                  }
                }}
                className="w-full px-3 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-xs sm:text-sm text-white focus:outline-none focus:border-[#00e5ff]"
              >
                <option value="รับสินค้าที่หน้าร้าน (วิทยาลัยอาชีวศึกษาเอเซีย)">
                  รับสินค้าที่หน้าร้าน (ฟรี)
                </option>
                <option value="จัดส่งพัสดุ (Flash / Kerry)">
                  จัดส่งพัสดุ (฿50 / ฟรีเมื่อครบ ฿2,500)
                </option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">สถานะการชำระเงิน</label>
              <select
                value={paymentStatus}
                onChange={(e) => setPaymentStatus(e.target.value as PaymentStatus)}
                className="w-full px-3 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-xs sm:text-sm text-white focus:outline-none focus:border-[#00e5ff]"
              >
                <option value="paid">ชำระเงินแล้ว</option>
                <option value="pending">รอตรวจสอบ</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">วิธีชำระเงิน</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as AdminOrder['paymentMethod'])}
                className="w-full px-3 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-xs sm:text-sm text-white focus:outline-none focus:border-[#00e5ff]"
              >
                <option value="PromptPay QR">PromptPay QR</option>
                <option value="โอนผ่านธนาคารกสิกรไทย">โอนผ่านธนาคารกสิกรไทย</option>
                <option value="โอนผ่านธนาคารไทยพาณิชย์">โอนผ่านธนาคารไทยพาณิชย์</option>
                <option value="ชำระเงินสดหน้าร้าน">ชำระเงินสดหน้าร้าน</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">LINE ID / อีเมล</label>
              <input
                type="text"
                value={customerContact}
                onChange={(e) => setCustomerContact(e.target.value)}
                placeholder="@line_id หรือ email"
                className="w-full px-3.5 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-sm text-white placeholder-[#CBD5E1]/50 focus:outline-none focus:border-[#00e5ff]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs text-[#CBD5E1] mb-1.5">ที่อยู่จัดส่ง / จุดรับสินค้า</label>
            <input
              type="text"
              value={shippingAddress}
              onChange={(e) => setShippingAddress(e.target.value)}
              className="w-full px-3.5 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-sm text-white focus:outline-none focus:border-[#00e5ff]"
            />
          </div>

          {/* Item Picker */}
          <div className="space-y-3 pt-2 border-t border-[#f0b940]/25">
            <label className="block text-xs font-semibold text-[#f0b940]">
              รายการอุปกรณ์เกมมิ่งเกียร์ในคำสั่งซื้อ
            </label>
            <div className="flex gap-2">
              <select
                value={selectedCatalogSku}
                onChange={(e) => setSelectedCatalogSku(e.target.value)}
                className="flex-1 px-3 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-xs sm:text-sm text-white focus:outline-none focus:border-[#00e5ff]"
              >
                {SAMPLE_HARDWARE_CATALOG.map((item) => (
                  <option key={item.sku} value={item.sku}>
                    [{item.sku}] {item.name} — ฿{item.unitPriceTHB.toLocaleString()}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAddItem}
                className="inline-flex items-center gap-1 px-4 py-2 rounded-md bg-[#00e5ff] text-[#091522] text-xs font-bold hover:bg-[#5ceeff] cursor-pointer shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>เพิ่มรายการ</span>
              </button>
            </div>

            <div className="space-y-2">
              {items.length === 0 ? (
                <div className="px-3.5 py-3 rounded-lg bg-[#132942]/60 border border-dashed border-[#f0b940]/30 text-xs text-[#CBD5E1] text-center">
                  ยังไม่มีรายการสินค้า — เลือกสินค้าด้านบนแล้วกดปุ่ม &ldquo;เพิ่มรายการ&rdquo;
                </div>
              ) : (
                items.map((item) => (
                  <div
                    key={item.sku}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#132942] border border-[#f0b940]/25 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-white truncate">{item.name}</div>
                      <div className="text-[#CBD5E1] font-mono">
                        ฿{item.unitPriceTHB.toLocaleString()} / ชิ้น
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        type="number"
                        min={1}
                        max={99}
                        value={item.quantity}
                        onChange={(e) => {
                          const qty = Math.max(1, Number(e.target.value) || 1);
                          setItems((prev) =>
                            prev.map((x) => (x.sku === item.sku ? {...x, quantity: qty} : x)),
                          );
                        }}
                        className="w-16 px-2 py-1 rounded bg-[#091522] border border-[#f0b940]/30 text-center font-mono tabular-nums text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((x) => x.sku !== item.sku))}
                        className="w-7 h-7 rounded-md bg-[#091522] border border-[#f0b940]/25 text-[#CBD5E1] hover:text-[#ff4d6d] hover:border-[#ff4d6d]/60 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                        aria-label={`ลบ ${item.name}`}
                        title="ลบสินค้ารายการนี้"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end pt-2 border-t border-[#f0b940]/25">
            <div>
              <label className="block text-xs text-[#CBD5E1] mb-1.5">ส่วนลดเพิ่มเติม (บาท)</label>
              <input
                type="number"
                min={0}
                value={discountTHB}
                onChange={(e) => setDiscountTHB(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-3.5 py-2 rounded-md bg-[#132942] border border-[#f0b940]/35 text-sm font-mono tabular-nums text-white"
              />
            </div>
            <div className="text-right">
              <div className="text-xs text-[#CBD5E1]">ยอดชำระสุทธิ (รวมค่าจัดส่ง ฿{shippingFee})</div>
              <div className="text-xl font-mono tabular-nums font-bold text-[#f0b940]">
                ฿{grandTotal.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-md border border-[#f0b940]/35 text-xs text-[#CBD5E1] hover:text-white cursor-pointer"
            >
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={items.length === 0}
              className="px-5 py-2.5 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold hover:bg-[#f5cc6d] cursor-pointer disabled:opacity-50"
            >
              บันทึกคำสั่งซื้อและเปิดใบเสร็จ A4
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
