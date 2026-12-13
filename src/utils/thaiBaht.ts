const THAI_NUMBERS = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า'];
const THAI_UNITS = ['', 'สิบ', 'ร้อย', 'พัน', 'หมื่น', 'แสน', 'ล้าน'];

function convertIntegerChunk(numStr: string): string {
  const digits = numStr.split('').map(Number);
  const len = digits.length;
  let result = '';

  for (let i = 0; i < len; i++) {
    const digit = digits[i];
    const pos = len - 1 - i;

    if (digit === 0) continue;

    if (pos === 1 && digit === 1) {
      result += 'สิบ';
    } else if (pos === 1 && digit === 2) {
      result += 'ยี่สิบ';
    } else if (pos === 0 && digit === 1 && len > 1) {
      // Only say เอ็ด if there's any non-zero digit before it in this chunk
      const hasHigherNonZero = digits.slice(0, len - 1).some((d) => d !== 0);
      result += hasHigherNonZero ? 'เอ็ด' : 'หนึ่ง';
    } else {
      result += THAI_NUMBERS[digit] + THAI_UNITS[pos];
    }
  }

  return result;
}

function convertIntegerToThai(num: number): string {
  if (num === 0) return 'ศูนย์';
  const str = Math.floor(num).toString();
  if (str.length <= 6) {
    return convertIntegerChunk(str);
  }
  const high = str.slice(0, str.length - 6);
  const low = str.slice(str.length - 6);
  return `${convertIntegerToThai(Number(high))}ล้าน${convertIntegerChunk(low)}`;
}

export function thaiBahtText(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return 'ศูนย์บาทถ้วน';
  const fixed = amount.toFixed(2);
  const [bahtStr, satangStr] = fixed.split('.');
  const baht = Number(bahtStr);
  const satang = Number(satangStr);

  if (baht === 0 && satang === 0) {
    return 'ศูนย์บาทถ้วน';
  }

  let text = '';
  if (baht > 0) {
    text += `${convertIntegerToThai(baht)}บาท`;
  }
  if (satang === 0) {
    text += 'ถ้วน';
  } else {
    text += `${convertIntegerChunk(satangStr)}สตางค์`;
  }

  return text;
}
