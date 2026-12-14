// Image PNG d'une facture (canvas) pour la partager sur WhatsApp, SMS, etc. — sans service externe.
import { formatCfa, formatDate, formatQty, formatPhone, invoiceNumber } from '../core/format.js';

const W = 900;
const PAD = 48;
const FONT = 'Roboto, "Segoe UI", Arial, sans-serif';

function wrap(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? `${line} ${w}` : w;
    if (ctx.measureText(t).width > maxWidth && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

export async function invoiceToPng(inv) {
  const items = inv.items || [];
  const measure = document.createElement('canvas').getContext('2d');
  measure.font = `500 28px ${FONT}`;
  const nameW = 330;
  const rowLines = items.map((it) => wrap(measure, it.name, nameW));
  const rowsH = rowLines.reduce((s, l) => s + 44 + (l.length - 1) * 34, 0);
  const extra = (Number(inv.discount) > 0 ? 44 : 0) + (Number(inv.advance) > 0 ? 88 : 0);
  const H = 420 + rowsH + 120 + extra + 160;

  const scale = 2;
  const c = document.createElement('canvas');
  c.width = W * scale; c.height = H * scale;
  const ctx = c.getContext('2d');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#dbe3ee'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(12, 12, W - 24, H - 24, 36); ctx.stroke();

  const num = invoiceNumber(inv.number || 0);
  ctx.fillStyle = '#1f2a44'; ctx.font = `700 40px ${FONT}`; ctx.textBaseline = 'alphabetic';
  ctx.fillText(inv.seller_name || '', PAD, 100, 460);
  if (inv.seller_phone) { ctx.fillStyle = '#6b7587'; ctx.font = `400 26px ${FONT}`; ctx.fillText(formatPhone(inv.seller_phone), PAD, 140); }
  ctx.textAlign = 'right';
  ctx.fillStyle = '#2f5bd3'; ctx.font = `700 32px ${FONT}`; ctx.fillText('FACTURE', W - PAD, 90);
  ctx.fillStyle = '#1f2a44'; ctx.font = `700 34px ${FONT}`; ctx.fillText(num, W - PAD, 132);
  ctx.fillStyle = '#6b7587'; ctx.font = `400 26px ${FONT}`; ctx.fillText(formatDate(inv.issued_on), W - PAD, 170);
  ctx.textAlign = 'left';
  ctx.strokeStyle = '#2f5bd3'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(PAD, 200); ctx.lineTo(W - PAD, 200); ctx.stroke();

  ctx.fillStyle = '#6b7587'; ctx.font = `500 22px ${FONT}`; ctx.fillText('CLIENT', PAD, 245);
  ctx.fillStyle = '#1f2a44'; ctx.font = `700 40px ${FONT}`; ctx.fillText(inv.client_name || '', PAD, 292, W - 2 * PAD);

  let y = 350;
  ctx.fillStyle = '#6b7587'; ctx.font = `500 21px ${FONT}`;
  ctx.fillText('DÉSIGNATION', PAD, y);
  ctx.textAlign = 'center'; ctx.fillText('QTÉ', 455, y);
  ctx.textAlign = 'right'; ctx.fillText('P.U.', 635, y); ctx.fillText('TOTAL', W - PAD, y);
  ctx.textAlign = 'left';
  y += 14; ctx.strokeStyle = '#edf0f5'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke();
  y += 14;

  items.forEach((it, i) => {
    ctx.fillStyle = '#1f2a44'; ctx.font = `400 28px ${FONT}`;
    rowLines[i].forEach((ln, k) => ctx.fillText(ln, PAD, y + 28 + k * 34));
    ctx.textAlign = 'center'; ctx.font = `400 25px ${FONT}`; ctx.fillText(`${formatQty(it.qty)}${it.unit ? ` ${it.unit}` : ''}`, 455, y + 28, 100);
    ctx.textAlign = 'right'; ctx.fillStyle = '#4b5568'; ctx.font = `400 22px ${FONT}`; ctx.fillText(formatCfa(it.unit_price), 635, y + 28);
    ctx.fillStyle = '#1f2a44'; ctx.font = `700 24px ${FONT}`; ctx.fillText(formatCfa(it.amount), W - PAD, y + 28);
    ctx.textAlign = 'left';
    y += 44 + (rowLines[i].length - 1) * 34;
    ctx.strokeStyle = '#f1f3f8'; ctx.beginPath(); ctx.moveTo(PAD, y); ctx.lineTo(W - PAD, y); ctx.stroke();
    y += 6;
  });

  y += 36;
  const right = (label, value, { bold = false, color = '#4b5568', size = 28 } = {}) => {
    ctx.textAlign = 'right'; ctx.fillStyle = color; ctx.font = `${bold ? 700 : 400} ${size}px ${FONT}`;
    ctx.fillText(value, W - PAD, y);
    ctx.textAlign = 'left'; ctx.font = `400 26px ${FONT}`; ctx.fillStyle = '#6b7587'; ctx.fillText(label, 470, y);
    y += size + 16;
  };
  right('Sous-total', formatCfa(inv.subtotal));
  if (Number(inv.discount) > 0) right('Remise', `-${formatCfa(inv.discount)}`);
  right('TOTAL', formatCfa(inv.total), { bold: true, color: '#2f5bd3', size: 40 });
  if (Number(inv.advance) > 0) {
    right('Avance versée', `-${formatCfa(inv.advance)}`);
    right('Reste à payer', formatCfa(inv.balance), { bold: true, color: '#1f2a44', size: 34 });
  }

  const fy = H - 90;
  ctx.strokeStyle = '#edf0f5'; ctx.beginPath(); ctx.moveTo(PAD, fy - 30); ctx.lineTo(W - PAD, fy - 30); ctx.stroke();
  ctx.fillStyle = '#1f2a44'; ctx.font = `400 26px ${FONT}`; ctx.fillText('Merci pour votre confiance.', PAD, fy);
  ctx.fillStyle = '#6b7587'; ctx.font = `400 22px ${FONT}`; ctx.fillText(`Facture ${num} · ${formatDate(inv.issued_on)}`, PAD, fy + 34);
  ctx.textAlign = 'right'; ctx.fillStyle = '#1f2a44'; ctx.font = `italic 38px Georgia, serif`; ctx.fillText(inv.seller_name || '', W - PAD, fy + 10, 380);

  return new Promise((resolve) => c.toBlob(resolve, 'image/png'));
}

/** Texte brut de la facture (repli quand le partage de fichiers est indisponible). */
export function invoiceToText(inv) {
  const lines = [`${inv.seller_name || 'Facture'} — FACTURE ${invoiceNumber(inv.number || 0)} (${formatDate(inv.issued_on)})`, `Client : ${inv.client_name}`, ''];
  for (const it of inv.items || []) lines.push(`• ${it.name} : ${formatQty(it.qty)} × ${formatCfa(it.unit_price)} = ${formatCfa(it.amount)}`);
  lines.push('');
  if (Number(inv.discount) > 0) lines.push(`Remise : -${formatCfa(inv.discount)}`);
  lines.push(`TOTAL : ${formatCfa(inv.total)}`);
  if (Number(inv.advance) > 0) lines.push(`Avance : ${formatCfa(inv.advance)} — Reste à payer : ${formatCfa(inv.balance)}`);
  lines.push('', 'Merci pour votre confiance.');
  return lines.join('\n');
}
