import {useEffect, useRef, useState} from 'react';
import {toPng} from 'html-to-image';
import {jsPDF} from 'jspdf';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Printer,
  X,
} from 'lucide-react';
import {STORE_IDENTITY} from '../data/orders';
import type {AdminOrder} from '../types/orders';
import {thaiBahtText} from '../utils/thaiBaht';

function isSafeSlipUrl(url?: string): boolean {
  if (!url) return false;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(url)) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function dataUrlToPdfBlob(dataUrl: string): Blob | null {
  const match = dataUrl.match(/^data:application\/pdf(?:;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;
  try {
    const binary = atob(match[1].replace(/\s+/g, ''));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], {type: 'application/pdf'});
  } catch {
    return null;
  }
}

interface ReceiptModalProps {
  order: AdminOrder | null;
  onClose: () => void;
  onMarkAsPaid?: (orderId: string) => void;
}

export function ReceiptModal({order, onClose, onMarkAsPaid}: ReceiptModalProps) {
  const receiptRef = useRef<HTMLDivElement | null>(null);
  const pdfIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [includeVatBreakdown, setIncludeVatBreakdown] = useState(true);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const hasStoredPdf = Boolean(order && (order.hasPdf || order.pdfUrl || order.pdfDataUrl));
  const [activeTab, setActiveTab] = useState<'pdf' | 'receipt'>('receipt');
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const [pdfLoadError, setPdfLoadError] = useState<string | null>(null);

  useEffect(() => {
    setExportMessage(null);
    if (!order) {
      setActiveTab('receipt');
      return;
    }
    setActiveTab(hasStoredPdf ? 'pdf' : 'receipt');
  }, [order?.id, hasStoredPdf]);

  useEffect(() => {
    if (!order || !hasStoredPdf) {
      setPdfBlobUrl(null);
      setIsLoadingPdf(false);
      setPdfLoadError(null);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;

    const loadPdf = async () => {
      setIsLoadingPdf(true);
      setPdfLoadError(null);
      try {
        if (order.pdfDataUrl) {
          const localBlob = dataUrlToPdfBlob(order.pdfDataUrl);
          if (localBlob && localBlob.size > 0) {
            objectUrl = URL.createObjectURL(localBlob);
            if (!cancelled) {
              setPdfBlobUrl(objectUrl);
              setIsLoadingPdf(false);
            }
            return;
          }
        }

        const targetUrl =
          order.pdfUrl || `/api/orders/pdf?order_code=${encodeURIComponent(order.id)}`;
        const res = await fetch(targetUrl);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const fetchedBlob = await res.blob();
        if (!fetchedBlob || fetchedBlob.size === 0) {
          throw new Error('EMPTY_PDF');
        }
        const typedBlob =
          fetchedBlob.type === 'application/pdf'
            ? fetchedBlob
            : new Blob([fetchedBlob], {type: 'application/pdf'});
        objectUrl = URL.createObjectURL(typedBlob);
        if (!cancelled) {
          setPdfBlobUrl(objectUrl);
        }
      } catch {
        if (!cancelled) {
          setPdfBlobUrl(null);
          setPdfLoadError('ไม่สามารถโหลดไฟล์ PDF ที่แนบมาได้ สามารถสลับดูใบเสร็จของร้านขนาด A4 แทนได้');
        }
      } finally {
        if (!cancelled) {
          setIsLoadingPdf(false);
        }
      }
    };

    void loadPdf();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [order?.id, order?.hasPdf, order?.pdfUrl, order?.pdfDataUrl, hasStoredPdf]);

  if (!order) return null;

  const subtotal = order.items.reduce((sum, item) => sum + item.quantity * item.unitPriceTHB, 0);
  const grandTotal =
    typeof order.totalAmount === 'number' && Number.isFinite(order.totalAmount)
      ? Math.max(0, order.totalAmount)
      : Math.max(0, subtotal - order.discountTHB + order.shippingFeeTHB);
  const preVatAmount = grandTotal / 1.07;
  const vatAmount = grandTotal - preVatAmount;

  const formatMoney = (val: number) =>
    val.toLocaleString('th-TH', {minimumFractionDigits: 2, maximumFractionDigits: 2});

  const handlePrintStoredPdf = () => {
    setExportMessage(null);
    const iframeWin = pdfIframeRef.current?.contentWindow;
    if (iframeWin) {
      try {
        iframeWin.focus();
        iframeWin.print();
        return;
      } catch {
        // Fallback below if browser blocks iframe print
      }
    }
    setExportMessage(
      'หากเบราว์เซอร์ไม่เปิดหน้าต่างสั่งพิมพ์อัตโนมัติ กรุณากดปุ่ม "ดาวน์โหลด PDF" เพื่อสั่งพิมพ์ไฟล์',
    );
  };

  const handleDownloadPDF = async () => {
    const node = receiptRef.current;
    if (!node) return;
    setIsExporting(true);
    setExportMessage(null);

    try {
      let dataUrl: string;
      try {
        dataUrl = await toPng(node, {
          pixelRatio: 2.2,
          backgroundColor: '#ffffff',
          cacheBust: true,
        });
      } catch {
        dataUrl = await toPng(node, {
          pixelRatio: 2.2,
          backgroundColor: '#ffffff',
          skipFonts: true,
        });
      }

      const pdf = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = 210;
      const pageHeight = 297;
      pdf.addImage(dataUrl, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
      pdf.save(`GEARPRO-Receipt-${order.receiptNumber}.pdf`);
      setExportMessage(`ดาวน์โหลดไฟล์ GEARPRO-Receipt-${order.receiptNumber}.pdf สำเร็จ`);
    } catch {
      setExportMessage('ไม่สามารถสร้างไฟล์ PDF ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
    } finally {
      setIsExporting(false);
    }
  };

  const pdfDownloadName = order.pdfFileName || `${order.id}.pdf`;

  return (
    <div className="print-modal-wrapper fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-start justify-center p-2 sm:p-6 overflow-y-auto">
      <div className="print-modal-shell w-full max-w-[920px] rounded-xl bg-[#091522] border border-[#f0b940]/60 shadow-2xl overflow-hidden my-auto">
        {/* Modal Control Toolbar (Hidden on Print) */}
        <div className="no-print px-4 sm:px-6 py-4 bg-[#132942] border-b border-[#f0b940]/35 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <FileText className="w-5 h-5 text-[#f0b940] shrink-0" />
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                {activeTab === 'pdf' && hasStoredPdf
                  ? `ไฟล์ PDF ที่แนบมากับคำสั่งซื้อ · ${order.id}`
                  : `ตัวอย่างใบเสร็จรับเงินขนาด A4 · ${order.receiptNumber}`}
              </h2>
              <p className="text-xs text-[#CBD5E1]">
                คำสั่งซื้อ {order.id} · {order.customerName}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasStoredPdf && (
              <div className="inline-flex items-center p-1 rounded-md bg-[#091522] border border-[#f0b940]/30 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveTab('pdf')}
                  className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'pdf'
                      ? 'bg-[#00e5ff] text-[#091522] font-bold'
                      : 'text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  ไฟล์ PDF จากหน้าร้าน
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('receipt')}
                  className={`px-2.5 py-1 rounded transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'receipt'
                      ? 'bg-[#f0b940] text-[#091522] font-bold'
                      : 'text-[#CBD5E1] hover:text-white'
                  }`}
                >
                  ใบเสร็จร้าน (A4)
                </button>
              </div>
            )}

            {activeTab === 'receipt' && (
              <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-[#091522] border border-[#f0b940]/30 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeVatBreakdown}
                  onChange={(e) => setIncludeVatBreakdown(e.target.checked)}
                  className="accent-[#f0b940]"
                />
                <span>แสดง VAT 7%</span>
              </label>
            )}

            {order.paymentStatus === 'pending' && onMarkAsPaid && (
              <button
                type="button"
                onClick={() => onMarkAsPaid(order.id)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#00e5ff]/15 border border-[#00e5ff]/60 text-[#00e5ff] text-xs font-semibold hover:bg-[#00e5ff]/25 transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>ยืนยันชำระเงินแล้ว</span>
              </button>
            )}

            {order.slipUrl && isSafeSlipUrl(order.slipUrl) && (
              <a
                href={order.slipUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md bg-[#091522] border border-[#f0b940]/45 text-[#f0b940] text-xs font-semibold hover:border-[#00e5ff] hover:text-[#00e5ff] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>ดูสลิปโอนเงิน</span>
              </a>
            )}

            {activeTab === 'pdf' && hasStoredPdf ? (
              <>
                <button
                  type="button"
                  onClick={handlePrintStoredPdf}
                  disabled={isLoadingPdf || !pdfBlobUrl}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#00e5ff] text-[#091522] text-xs font-bold hover:bg-[#67e8f9] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4" />
                  <span>สั่งพิมพ์ PDF</span>
                </button>
                {pdfBlobUrl && (
                  <a
                    href={pdfBlobUrl}
                    download={pdfDownloadName}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold hover:bg-[#f5cc6d] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-4 h-4" />
                    <span>ดาวน์โหลด PDF</span>
                  </a>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#091522] border border-[#00e5ff]/60 text-[#00e5ff] text-xs font-bold hover:bg-[#00e5ff]/15 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4" />
                  <span>สั่งพิมพ์</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadPDF}
                  disabled={isExporting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold hover:bg-[#f5cc6d] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
                >
                  {isExporting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Download className="w-4 h-4" />
                  )}
                  <span>{isExporting ? 'กำลังสร้างไฟล์ PDF...' : 'บันทึกเป็น PDF'}</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-md text-[#CBD5E1] hover:text-white hover:bg-[#091522] transition-colors cursor-pointer"
              aria-label="ปิดหน้าต่างใบเสร็จ"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {exportMessage && (
          <div className="no-print px-6 py-2.5 bg-[#091522] border-b border-[#00e5ff]/40 text-xs text-[#00e5ff] flex items-center justify-between">
            <span>{exportMessage}</span>
            <button
              type="button"
              onClick={() => setExportMessage(null)}
              className="text-[#CBD5E1] hover:text-white cursor-pointer"
            >
              ปิด
            </button>
          </div>
        )}

        {/* Preview Area: Stored PDF Viewer OR A4 Receipt Sheet */}
        {activeTab === 'pdf' && hasStoredPdf ? (
          <div className="no-print p-4 sm:p-6 bg-[#060f19] flex flex-col items-center gap-3">
            {isLoadingPdf ? (
              <div className="w-full max-w-[900px] h-[60vh] flex flex-col items-center justify-center gap-3 rounded-lg bg-[#091522] border border-[#f0b940]/30 text-sm text-[#CBD5E1]">
                <Loader2 className="w-7 h-7 text-[#00e5ff] animate-spin" />
                <span>กำลังโหลดไฟล์ PDF ({pdfDownloadName})...</span>
              </div>
            ) : pdfLoadError || !pdfBlobUrl ? (
              <div className="w-full max-w-[900px] p-8 rounded-lg bg-[#091522] border border-[#f0b940]/40 text-center space-y-3">
                <p className="text-sm text-[#f5d0fe]">
                  {pdfLoadError || 'ไม่พบไฟล์ PDF ที่บันทึกไว้สำหรับคำสั่งซื้อนี้'}
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('receipt')}
                  className="px-4 py-2 rounded-md bg-[#f0b940] text-[#091522] text-xs font-bold hover:bg-[#f5cc6d] cursor-pointer"
                >
                  เปิดดูใบเสร็จรับเงินของร้าน (A4)
                </button>
              </div>
            ) : (
              <div className="w-full max-w-[900px] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#CBD5E1] px-1">
                  <span>
                    ไฟล์ต้นฉบับ: <span className="font-mono text-[#00e5ff]">{pdfDownloadName}</span>
                  </span>
                  <span className="text-[11px] text-[#94a3b8]">
                    กด &ldquo;สั่งพิมพ์ PDF&rdquo; ด้านบนเพื่อพิมพ์ไฟล์นี้ หรือกด &ldquo;ดาวน์โหลด PDF&rdquo;
                  </span>
                </div>
                <iframe
                  ref={pdfIframeRef}
                  src={pdfBlobUrl}
                  title={`PDF ใบสั่งซื้อ ${order.id}`}
                  className="w-full h-[74vh] min-h-[520px] bg-white rounded-lg border border-[#cbd5e1]"
                />
              </div>
            )}
          </div>
        ) : (
        <div className="p-4 sm:p-6 bg-[#060f19] overflow-x-auto flex justify-center print-modal-wrapper">
          <div
            id="a4-receipt-sheet"
            ref={receiptRef}
            style={{
              width: '210mm',
              minHeight: '297mm',
              backgroundColor: '#ffffff',
              color: '#0f172a',
              fontFamily: '"Prompt", system-ui, sans-serif',
            }}
            className="shrink-0 shadow-2xl flex flex-col justify-between relative border border-[#cbd5e1]"
          >
            {/* Top Midnight Navy + Gold Trim Bar */}
            <div>
              <div
                style={{
                  height: '6px',
                  background: 'linear-gradient(90deg, #091522 0%, #f0b940 50%, #091522 100%)',
                }}
              />

              <div className="px-10 pt-8 pb-6 space-y-6">
                {/* Store Header & Receipt Title */}
                <div className="flex items-start justify-between gap-6 border-b-2 border-[#091522] pb-6">
                  <div className="flex items-start gap-4">
                    <img
                      src={STORE_IDENTITY.logoPath}
                      alt="GEAR PRO STORE Logo"
                      referrerPolicy="no-referrer"
                      className="w-20 h-20 rounded-lg object-contain bg-[#091522] border-2 border-[#f0b940] shrink-0"
                    />
                    <div className="space-y-1">
                      <h1 className="text-2xl font-bold tracking-wide text-[#091522]">
                        {STORE_IDENTITY.name}
                      </h1>
                      <p className="text-xs font-medium text-[#334155]">
                        {STORE_IDENTITY.subtitle}
                      </p>
                      <div className="text-[11px] text-[#475569] space-y-0.5 pt-1">
                        <div>ที่ตั้ง: {STORE_IDENTITY.location}</div>
                        <div>
                          เว็บไซต์: <span className="font-medium text-[#091522]">{STORE_IDENTITY.website}</span>
                        </div>
                        <div>
                          โทร: {STORE_IDENTITY.phones.join(', ')} · LINE: {STORE_IDENTITY.lineId} · {STORE_IDENTITY.email}
                        </div>
                        <div>เลขประจำตัวผู้เสียภาษี: {STORE_IDENTITY.taxId}</div>
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-1.5">
                    <div className="inline-block px-4 py-1.5 bg-[#091522] text-[#f0b940] text-sm font-bold tracking-wide rounded">
                      ใบเสร็จรับเงิน / RECEIPT
                    </div>
                    <div className="text-xs text-[#334155] pt-1 space-y-0.5">
                      <div>
                        เลขที่ใบเสร็จ:{' '}
                        <span className="font-mono font-bold text-[#091522]">{order.receiptNumber}</span>
                      </div>
                      <div>
                        อ้างอิงคำสั่งซื้อ:{' '}
                        <span className="font-mono font-semibold text-[#091522]">{order.id}</span>
                      </div>
                      {order.trackingCode && (
                        <div>
                          รหัสติดตามสถานะ:{' '}
                          <span className="font-mono font-semibold text-[#091522]">{order.trackingCode}</span>
                        </div>
                      )}
                      <div>วันที่ออกใบเสร็จ: {order.receiptDate}</div>
                      <div>
                        สถานะ:{' '}
                        <span
                          className={`font-semibold ${
                            order.paymentStatus === 'paid'
                              ? 'text-[#047857]'
                              : order.paymentStatus === 'pending'
                                ? 'text-[#b45309]'
                                : 'text-[#b91c1c]'
                          }`}
                        >
                          {order.paymentStatus === 'paid'
                            ? 'ชำระเงินเรียบร้อยแล้ว'
                            : order.paymentStatus === 'pending'
                              ? 'รอตรวจสอบการชำระเงิน'
                              : 'ยกเลิกคำสั่งซื้อ'}
                        </span>
                        {order.orderStatusText && (
                          <span className="text-[#475569]"> · {order.orderStatusText}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Buyer & Shipping Grid */}
                <div className="grid grid-cols-12 gap-4 text-xs">
                  <div className="col-span-7 p-4 rounded-lg bg-[#f8fafc] border border-[#cbd5e1] space-y-1">
                    <div className="text-[11px] font-bold text-[#091522] uppercase tracking-wider">
                      ข้อมูลผู้ซื้อ / Customer Information
                    </div>
                    <div className="text-sm font-bold text-[#0f172a] pt-0.5">
                      {order.customerName}
                    </div>
                    <div className="text-[#334155]">
                      โทรศัพท์: <span className="font-mono">{order.customerPhone}</span> · ติดต่อ: {order.customerContact}
                    </div>
                    <div className="text-[#334155] leading-relaxed">
                      ที่อยู่จัดส่ง/รับสินค้า: {order.shippingAddress}
                    </div>
                  </div>

                  <div className="col-span-5 p-4 rounded-lg bg-[#f8fafc] border border-[#cbd5e1] space-y-1">
                    <div className="text-[11px] font-bold text-[#091522] uppercase tracking-wider">
                      การชำระเงินและการจัดส่ง
                    </div>
                    <div className="text-[#0f172a] font-semibold pt-0.5">
                      {order.paymentMethod}
                    </div>
                    <div className="text-[#334155]">{order.shippingMethod}</div>
                    <div className="text-[#475569] text-[11px] pt-1">
                      รอบเวลาสั่งซื้อ: {order.orderDate}
                    </div>
                  </div>
                </div>

                {/* Items Table */}
                <div className="border border-[#cbd5e1] rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#091522] text-white text-xs">
                        <th className="py-2.5 px-3 w-12 text-center font-semibold">ลำดับ</th>
                        <th className="py-2.5 px-3 font-semibold">รายการสินค้าและรายละเอียด (Product)</th>
                        <th className="py-2.5 px-3 w-20 text-center font-semibold">จำนวน</th>
                        <th className="py-2.5 px-3 w-28 text-right font-semibold">ราคา/หน่วย</th>
                        <th className="py-2.5 px-3 w-32 text-right font-semibold">รวมเงิน (บาท)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#e2e8f0] text-xs">
                      {order.items.map((item, idx) => (
                        <tr key={`${item.sku}-${idx}`} className={idx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'}>
                          <td className="py-3 px-3 text-center font-mono tabular-nums text-[#475569]">
                            {idx + 1}
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-semibold text-[#0f172a]">{item.name}</div>
                            {item.option && (
                              <div className="text-[11px] text-[#334155]">
                                ตัวเลือก: {item.option}
                              </div>
                            )}
                            <div className="text-[11px] text-[#64748b] font-mono">
                              SKU: {item.sku} · {item.category}
                            </div>
                          </td>
                          <td className="py-3 px-3 text-center font-mono tabular-nums text-[#0f172a]">
                            {item.quantity}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-[#334155]">
                            {formatMoney(item.unitPriceTHB)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#0f172a]">
                            {formatMoney(item.quantity * item.unitPriceTHB)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Summary & Thai Baht Text */}
                <div className="grid grid-cols-12 gap-5 items-start pt-2">
                  <div className="col-span-7 space-y-3">
                    <div className="p-3.5 rounded-lg bg-[#f8fafc] border border-[#cbd5e1]">
                      <div className="text-[11px] text-[#475569]">จำนวนเงินรวมทั้งสิ้น (ตัวอักษร)</div>
                      <div className="text-sm font-bold text-[#091522] mt-0.5">
                        ({thaiBahtText(grandTotal)})
                      </div>
                    </div>

                    {order.notes && (
                      <div className="text-[11px] text-[#475569] leading-relaxed">
                        <span className="font-semibold text-[#0f172a]">หมายเหตุ:</span> {order.notes}
                      </div>
                    )}

                    <div className="text-[11px] text-[#475569] space-y-0.5 pt-1">
                      <div>• สินค้าทุกชิ้นเป็นของแท้ 100% รับประกันศูนย์ไทยตามเงื่อนไขผู้ผลิต</div>
                      <div>• โปรดเก็บใบเสร็จฉบับนี้ไว้เป็นหลักฐานสำหรับใช้สิทธิ์รับประกันหรือเคลมสินค้า</div>
                    </div>
                  </div>

                  <div className="col-span-5 border border-[#cbd5e1] rounded-lg overflow-hidden text-xs">
                    <div className="divide-y divide-[#e2e8f0]">
                      <div className="px-4 py-2.5 flex justify-between text-[#334155]">
                        <span>รวมเป็นเงิน (Subtotal)</span>
                        <span className="font-mono tabular-nums font-medium text-[#0f172a]">
                          ฿{formatMoney(subtotal)}
                        </span>
                      </div>
                      {order.discountTHB > 0 && (
                        <div className="px-4 py-2.5 flex justify-between text-[#b45309]">
                          <span>{order.discountLabel ?? 'ส่วนลดพิเศษ'}</span>
                          <span className="font-mono tabular-nums font-medium">
                            -฿{formatMoney(order.discountTHB)}
                          </span>
                        </div>
                      )}
                      <div className="px-4 py-2.5 flex justify-between text-[#334155]">
                        <span>ค่าจัดส่งสินค้า</span>
                        <span className="font-mono tabular-nums font-medium text-[#0f172a]">
                          {order.shippingFeeTHB === 0 ? 'ฟรี (฿0.00)' : `฿${formatMoney(order.shippingFeeTHB)}`}
                        </span>
                      </div>
                      {includeVatBreakdown && (
                        <>
                          <div className="px-4 py-2 flex justify-between text-[11px] text-[#64748b] bg-[#f8fafc]">
                            <span>มูลค่าสินค้าก่อนภาษี</span>
                            <span className="font-mono tabular-nums">฿{formatMoney(preVatAmount)}</span>
                          </div>
                          <div className="px-4 py-2 flex justify-between text-[11px] text-[#64748b] bg-[#f8fafc]">
                            <span>ภาษีมูลค่าเพิ่ม 7% (รวมในราคาแล้ว)</span>
                            <span className="font-mono tabular-nums">฿{formatMoney(vatAmount)}</span>
                          </div>
                        </>
                      )}
                      <div className="px-4 py-3 bg-[#091522] text-white flex justify-between items-center">
                        <span className="font-bold text-sm">ยอดชำระสุทธิ</span>
                        <span className="font-mono tabular-nums font-bold text-base text-[#f0b940]">
                          ฿{formatMoney(grandTotal)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Signatures & Footer */}
            <div className="px-10 pb-8 pt-6 space-y-6">
              <div className="grid grid-cols-2 gap-10 pt-6 border-t border-[#e2e8f0] text-xs text-center text-[#334155]">
                <div className="space-y-8">
                  <div className="h-10 border-b border-dashed border-[#94a3b8] w-56 mx-auto" />
                  <div>
                    <div className="font-semibold text-[#0f172a]">ผู้รับสินค้า / Customer Signature</div>
                    <div className="text-[11px] text-[#64748b] mt-0.5">วันที่ ........../........../..........</div>
                  </div>
                </div>
                <div className="space-y-8">
                  <div className="h-10 border-b border-dashed border-[#94a3b8] w-56 mx-auto flex items-end justify-center pb-1 font-semibold text-[#091522]">
                    นภัสสร เจริญสุข
                  </div>
                  <div>
                    <div className="font-semibold text-[#0f172a]">ผู้มีอำนาจลงนาม / ผู้รับเงิน (GEAR PRO STORE)</div>
                    <div className="text-[11px] text-[#64748b] mt-0.5">วันที่ {order.receiptDate}</div>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[#cbd5e1] flex items-center justify-between text-[10px] text-[#64748b]">
                <span>GEAR PRO STORE · {STORE_IDENTITY.location}</span>
                <span>{STORE_IDENTITY.website}</span>
              </div>
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
