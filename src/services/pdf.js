// src/services/pdf.js
const PDFDocument = require('pdfkit');

function formatBRL(v) {
  return Number(v).toFixed(2).replace('.', ',');
}

function formatDateTime(date) {
  try {
    return new Date(date).toLocaleString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return String(date);
  }
}

function formatDate(date) {
  try {
    return new Date(date).toLocaleDateString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  } catch {
    return String(date);
  }
}

function generatePurchasesPDF({ storeName, user, purchases, validityDays }) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ margin: 50, size: 'A4' });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const phone = (user.whatsapp_jid || '').replace(/@.*$/, '').replace(/:\d+$/, '');
      const userName = user.push_name || '(sem nome)';
      const now = formatDateTime(new Date());

      doc.fontSize(20).text(storeName || '', { align: 'center' });
      doc.moveDown(0.3);
      doc.fontSize(14).text('Histórico de Compras e Credenciais', { align: 'center' });
      doc.moveDown(1);

      doc.fontSize(11).fillColor('black');
      doc.text(`ID / Número: ${phone}`);
      doc.text(`Nome: ${userName}`);
      doc.text(`Telefone: ${phone}`);
      doc.text(`Data/Hora: ${now} (Horário de Brasília)`);
      doc.moveDown(1);

      doc.fontSize(13).text('Compras realizadas', { underline: true });
      doc.moveDown(0.7);

      if (!purchases || purchases.length === 0) {
        doc.fontSize(11).text('Você ainda não realizou nenhuma compra.');
      } else {
        purchases.forEach((p, idx) => {
          const created = new Date(p.created_at);
          const expiresAt = p.expires_at
            ? new Date(p.expires_at)
            : new Date(created.getTime() + (validityDays || 30) * 24 * 60 * 60 * 1000);

          const email = p.email || user.email || '(não cadastrado)';
          const password = p.password || user.product_password || '(não cadastrado)';

          doc.fontSize(11);
          doc.text(`${idx + 1}. ${p.product_name}`);
          doc.text(`   Valor: R$ ${formatBRL(p.amount)}`);
          doc.text(`   Solicitado em: ${formatDateTime(created)}`);
          doc.text(`   Expira em: ${formatDate(expiresAt)}`);
          doc.text(`   E-mail: ${email}`);
          doc.text(`   Senha: ${password}`);
          doc.moveDown(0.5);
        });
      }

      doc.moveDown(1);
      doc.fontSize(10).text(`Documento gerado automaticamente pela ${storeName || ''}.`, { align: 'center' });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = { generatePurchasesPDF, formatBRL, formatDateTime, formatDate };
