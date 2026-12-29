import QRCode from 'qrcode';

export function toDataUrl(text, { width = 560 } = {}) {
  return QRCode.toDataURL(text, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width,
    color: { dark: '#0b1020', light: '#ffffff' },
  });
}

export function toPngBuffer(text, { width = 560 } = {}) {
  return QRCode.toBuffer(text, {
    type: 'png',
    errorCorrectionLevel: 'M',
    margin: 1,
    width,
    color: { dark: '#0b1020', light: '#ffffff' },
  });
}
