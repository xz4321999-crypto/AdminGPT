import {useMemo, useState} from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  Plus,
  Search,
  ShoppingBag,
  Wallet,
  XCircle,
} from 'lucide-react';
import {CreateOrderModal} from './components/CreateOrderModal';
import {ReceiptModal} from './components/ReceiptModal';
import {INITIAL_ADMIN_ORDERS, STORE_IDENTITY} from './data/orders';
import type {AdminOrder, PaymentStatus} from './types/orders';

export default function App() {
  const [orders, setOrders] = useState<AdminOrder[]>(INITIAL_ADMIN_ORDERS);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PaymentStatus>('all');
  const [selectedOrderForReceipt, setSelectedOrderForReceipt] = useState<AdminOrder | null>(null);
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);

  const calcOrderTotal = (order: AdminOrder) => {
    const subtotal = order.items.reduce((sum, i) => sum + i.quantity * i.unitPriceTHB, 0);
    return Math.max(0, subtotal - order.discountTHB + order.shippingFeeTHB);
  };

  const summary = useMemo(() => {
    const paidOrders = orders.filter((o) => o.paymentStatus === 'paid');
    const pendingOrders = orders.filter((o) => o.paymentStatus === 'pending');
    const totalRevenue = paidOrders.reduce((sum, o) => sum + calcOrderTotal(o), 0);
    return {
      totalRevenue,
      totalCount: orders.length,
      paidCount: paidOrders.length,
      pendingCount: pendingOrders.length,
    };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((order) => {
      if (statusFilter !== 'all' && order.paymentStatus !== statusFilter) return false;
      if (!q) return true;
      const itemMatch = order.items.some(
        (item) => item.name.toLowerCase().includes(q) || item.sku.toLowerCase().includes(q),
      );
      return (
        order.id.toLowerCase().includes(q) ||
        order.receiptNumber.toLowerCase().includes(q) ||
        order.customerName.toLowerCase().includes(q) ||
        order.customerPhone.toLowerCase().includes(q) ||
        itemMatch
      );
    });
  }, [orders, searchQuery, statusFilter]);

  const handleMarkAsPaid = (orderId: string) => {
    setOrders((prev) =>
      prev.map((o) => (o.id === orderId ? {...o, paymentStatus: 'paid'} : o)),
    );
    setSelectedOrderForReceipt((prev) =>
      prev && prev.id === orderId ? {...prev, paymentStatus: 'paid'} : prev,
    );
  };

  const handleCreateOrder = (newOrder: AdminOrder) => {
    setOrders((prev) => [newOrder, ...prev]);
    setSelectedOrderForReceipt(newOrder);
  };

  const renderStatus = (status: PaymentStatus) => {
    if (status === 'paid') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#00e5ff] whitespace-nowrap">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>ชำระเงินแล้ว</span>
        </span>
      );
    }
    if (status === 'pending') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#f0b940] whitespace-nowrap">
          <Clock className="w-4 h-4 shrink-0" />
          <span>รอตรวจสอบ</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#d946ef] whitespace-nowrap">
        <XCircle className="w-4 h-4 shrink-0" />
        <span>ยกเลิก</span>
      </span>
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#091522] text-white">
      {/* Top Bar Contract: 3 clean zones + subtle RGB hairline accent */}
      <header className="no-print sticky top-0 z-40 bg-[#091522]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Title with Store Logo */}
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <img
              src={STORE_IDENTITY.logoPath}
              alt="GEAR PRO STORE Logo"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-md border border-[#f0b940]/70 object-contain bg-[#091522] shrink-0"
            />
            <span className="font-bold text-lg tracking-wide text-white whitespace-nowrap shrink-0">
              GEAR PRO STORE
            </span>
          </div>

          {/* Zone 2: Clean single-line navigation filters & storefront link */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium" aria-label="Primary">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === 'all' ? 'text-[#f0b940]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              รายการคำสั่งซื้อ
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('paid')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === 'paid' ? 'text-[#00e5ff]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              ชำระเงินแล้ว
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('pending')}
              className={`py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                statusFilter === 'pending' ? 'text-[#f0b940]' : 'text-[#CBD5E1] hover:text-white'
              }`}
            >
              รอตรวจสอบ
            </button>
            <a
              href={STORE_IDENTITY.website}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 py-1.5 text-[#CBD5E1] hover:text-[#00e5ff] whitespace-nowrap shrink-0 transition-colors"
            >
              <span>หน้าร้านออนไลน์</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </nav>

          {/* Zone 3: 1 Primary Action Button */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setIsCreateModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs sm:text-sm font-bold hover:bg-[#f5cc6d] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>สร้างคำสั่งซื้อใหม่</span>
            </button>
          </div>
        </div>
        <div className="h-[2px] w-full rgb-hairline-top opacity-80" />
      </header>

      {/* Main Content Workspace */}
      <main className="no-print flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        {/* Page Heading */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#f0b940]/25 pb-5">
          <div>
            <p className="text-xs font-mono text-[#00e5ff]">
              ADMIN ORDER & A4 RECEIPT CONSOLE
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-white mt-1">
              แดชบอร์ดจัดการคำสั่งซื้อและออกใบเสร็จรับเงิน
            </h1>
            <p className="text-sm text-[#CBD5E1] mt-1">
              {STORE_IDENTITY.location} · กดปุ่ม "สร้างใบเสร็จ" ในแต่ละคำสั่งซื้อเพื่อดูตัวอย่างขนาด A4 ดาวน์โหลด PDF หรือสั่งพิมพ์ได้ทันที
            </p>
          </div>
          <div className="text-xs font-mono text-[#CBD5E1]">
            อัปเดตข้อมูลล่าสุด: {orders[0]?.orderDate}
          </div>
        </div>

        {/* 4 Summary Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Order Summary">
          <div className="p-5 rounded-xl bg-[#132942] border border-[#f0b940]/45 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
              <span>ยอดขายรวม (ชำระเงินแล้ว)</span>
              <Wallet className="w-4 h-4 text-[#f0b940]" />
            </div>
            <div className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-[#f0b940]">
              ฿{summary.totalRevenue.toLocaleString()}
            </div>
            <div className="text-xs text-[#CBD5E1]">ไม่รวมรายการที่ยกเลิกและรอตรวจสอบ</div>
          </div>

          <div className="p-5 rounded-xl bg-[#132942] border border-[#f0b940]/30 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
              <span>จำนวนคำสั่งซื้อทั้งหมด</span>
              <ShoppingBag className="w-4 h-4 text-[#00e5ff]" />
            </div>
            <div className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-white">
              {summary.totalCount} รายการ
            </div>
            <div className="text-xs text-[#CBD5E1]">อุปกรณ์เสริมและเกมมิ่งเกียร์</div>
          </div>

          <div className="p-5 rounded-xl bg-[#132942] border border-[#00e5ff]/40 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
              <span>ชำระเงินแล้ว</span>
              <CheckCircle2 className="w-4 h-4 text-[#00e5ff]" />
            </div>
            <div className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-[#00e5ff]">
              {summary.paidCount} รายการ
            </div>
            <div className="text-xs text-[#CBD5E1]">พร้อมออกใบเสร็จและจัดส่ง</div>
          </div>

          <div className="p-5 rounded-xl bg-[#132942] border border-[#f0b940]/35 space-y-2">
            <div className="flex items-center justify-between text-xs text-[#CBD5E1]">
              <span>รอตรวจสอบยอดโอน</span>
              <Clock className="w-4 h-4 text-[#f0b940]" />
            </div>
            <div className="text-2xl sm:text-3xl font-mono tabular-nums font-bold text-[#f0b940]">
              {summary.pendingCount} รายการ
            </div>
            <div className="text-xs text-[#CBD5E1]">รอเช็กสลิป PromptPay / ธนาคาร</div>
          </div>
        </section>

        {/* Search & Filter Controls */}
        <section className="rounded-xl bg-[#132942] border border-[#f0b940]/40 overflow-hidden">
          <div className="p-5 border-b border-[#f0b940]/25 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#CBD5E1] absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาเลขที่คำสั่งซื้อ, เลขที่ใบเสร็จ, ชื่อลูกค้า หรือรุ่นสินค้า..."
                className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#091522] border border-[#f0b940]/35 text-sm text-white placeholder-[#CBD5E1]/60 focus:outline-none focus:border-[#00e5ff]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 p-1 rounded-lg bg-[#091522] border border-[#f0b940]/25">
              {(
                [
                  {id: 'all', label: `ทั้งหมด (${orders.length})`},
                  {id: 'paid', label: `ชำระเงินแล้ว (${summary.paidCount})`},
                  {id: 'pending', label: `รอตรวจสอบ (${summary.pendingCount})`},
                  {
                    id: 'cancelled',
                    label: `ยกเลิก (${orders.filter((o) => o.paymentStatus === 'cancelled').length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-[#f0b940] text-[#091522] font-bold'
                      : 'text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Desktop Orders Table */}
          {filteredOrders.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <p className="text-base font-semibold text-white">ไม่พบคำสั่งซื้อที่ตรงกับเงื่อนไข</p>
              <p className="text-xs text-[#CBD5E1]">ลองเปลี่ยนคำค้นหาหรือรีเซ็ตตัวกรองสถานะ</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('all');
                }}
                className="px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold cursor-pointer"
              >
                แสดงคำสั่งซื้อทั้งหมด
              </button>
            </div>
          ) : (
            <>
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-[#091522]/75 border-b border-[#f0b940]/25 text-xs font-medium text-[#f0b940]">
                      <th className="py-3.5 px-5">รหัสคำสั่งซื้อ</th>
                      <th className="py-3.5 px-4">วันที่</th>
                      <th className="py-3.5 px-4">ชื่อลูกค้า</th>
                      <th className="py-3.5 px-4">รายการสินค้าและจำนวน</th>
                      <th className="py-3.5 px-4 text-right">ยอดรวมสุทธิ</th>
                      <th className="py-3.5 px-4">สถานะการชำระเงิน</th>
                      <th className="py-3.5 px-5 text-right">ออกเอกสาร</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f0b940]/15 text-sm">
                    {filteredOrders.map((order) => {
                      const total = calcOrderTotal(order);
                      return (
                        <tr
                          key={order.id}
                          className="hover:bg-[#091522]/45 transition-colors"
                        >
                          <td className="py-4 px-5 align-top whitespace-nowrap">
                            <div className="font-mono font-bold text-white">{order.id}</div>
                            <div className="text-xs font-mono text-[#CBD5E1]">
                              {order.receiptNumber}
                            </div>
                          </td>

                          <td className="py-4 px-4 align-top text-xs text-[#CBD5E1] whitespace-nowrap">
                            {order.orderDate}
                          </td>

                          <td className="py-4 px-4 align-top">
                            <div className="font-semibold text-white">{order.customerName}</div>
                            <div className="text-xs font-mono text-[#CBD5E1] mt-0.5">
                              {order.customerPhone}
                            </div>
                          </td>

                          <td className="py-4 px-4 align-top">
                            <ul className="space-y-1 text-xs text-[#CBD5E1]">
                              {order.items.map((item) => (
                                <li key={item.sku} className="flex items-center justify-between gap-4">
                                  <span className="text-white/95 truncate max-w-[260px]">
                                    {item.name}
                                  </span>
                                  <span className="font-mono tabular-nums text-[#f0b940] shrink-0">
                                    x{item.quantity}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </td>

                          <td className="py-4 px-4 align-top text-right whitespace-nowrap">
                            <div className="font-mono tabular-nums font-bold text-white">
                              ฿{total.toLocaleString()}
                            </div>
                            <div className="text-[11px] text-[#CBD5E1]">{order.paymentMethod}</div>
                          </td>

                          <td className="py-4 px-4 align-top">
                            <div className="space-y-1.5">
                              {renderStatus(order.paymentStatus)}
                              {order.paymentStatus === 'pending' && (
                                <button
                                  type="button"
                                  onClick={() => handleMarkAsPaid(order.id)}
                                  className="block text-[11px] text-[#00e5ff] hover:underline cursor-pointer"
                                >
                                  อนุมัติยอดชำระเงิน
                                </button>
                              )}
                            </div>
                          </td>

                          <td className="py-4 px-5 align-top text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedOrderForReceipt(order)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold hover:bg-[#f5cc6d] hover:shadow-[0_0_12px_rgba(0,229,255,0.35)] transition-all cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>สร้างใบเสร็จ</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile / Tablet Card View */}
              <div className="lg:hidden divide-y divide-[#f0b940]/20">
                {filteredOrders.map((order) => {
                  const total = calcOrderTotal(order);
                  return (
                    <div key={order.id} className="p-4 sm:p-5 space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-mono text-sm font-bold text-white">{order.id}</div>
                          <div className="text-xs text-[#CBD5E1]">{order.orderDate}</div>
                        </div>
                        {renderStatus(order.paymentStatus)}
                      </div>

                      <div>
                        <div className="text-sm font-semibold text-white">{order.customerName}</div>
                        <div className="text-xs font-mono text-[#CBD5E1]">{order.customerPhone}</div>
                      </div>

                      <div className="p-3 rounded-lg bg-[#091522] border border-[#f0b940]/20 space-y-1 text-xs">
                        {order.items.map((item) => (
                          <div key={item.sku} className="flex justify-between gap-2">
                            <span className="text-[#CBD5E1] truncate">{item.name}</span>
                            <span className="font-mono text-[#f0b940] shrink-0">x{item.quantity}</span>
                          </div>
                        ))}
                      </div>

                      <div className="flex items-center justify-between pt-1">
                        <div>
                          <div className="text-xs text-[#CBD5E1]">{order.paymentMethod}</div>
                          <div className="text-base font-mono tabular-nums font-bold text-[#f0b940]">
                            ฿{total.toLocaleString()}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {order.paymentStatus === 'pending' && (
                            <button
                              type="button"
                              onClick={() => handleMarkAsPaid(order.id)}
                              className="px-3 py-2 rounded-md border border-[#00e5ff]/50 text-[#00e5ff] text-xs font-semibold cursor-pointer"
                            >
                              อนุมัติยอด
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedOrderForReceipt(order)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold cursor-pointer"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>สร้างใบเสร็จ</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="no-print border-t border-[#f0b940]/25 bg-[#060f19] py-6 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-[#CBD5E1]">
          <div>
            <span className="font-semibold text-white">{STORE_IDENTITY.name}</span> · {STORE_IDENTITY.location}
          </div>
          <div className="flex items-center gap-4">
            <span>LINE: {STORE_IDENTITY.lineId}</span>
            <span>โทร: {STORE_IDENTITY.phones[0]}</span>
            <a
              href={STORE_IDENTITY.website}
              target="_blank"
              rel="noreferrer"
              className="text-[#00e5ff] hover:underline"
            >
              gg-six-sepia.vercel.app
            </a>
          </div>
        </div>
      </footer>

      {/* A4 Receipt Preview & PDF / Print Modal */}
      <ReceiptModal
        order={selectedOrderForReceipt}
        onClose={() => setSelectedOrderForReceipt(null)}
        onMarkAsPaid={handleMarkAsPaid}
      />

      {/* Create New Order Modal */}
      <CreateOrderModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreateOrder={handleCreateOrder}
        nextSequenceNumber={90 + orders.length}
      />
    </div>
  );
}
