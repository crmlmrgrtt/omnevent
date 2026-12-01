import { jsPDF } from 'jspdf';
import { callProxy } from '../lib/backendProxy';

function formatCertDate(input) {
  if (!input) return 'Date TBA';
  const dt = new Date(input);
  if (Number.isNaN(dt.getTime())) return String(input);
  return dt.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function unwrapProxyData(res) {
  if (res && typeof res === 'object' && res.data && !Array.isArray(res.data)) {
    return res.data;
  }
  return res || {};
}

async function resolveStorageUrl(filePath, certificateId = null) {
  if (!filePath) return '';
  const raw = String(filePath).trim();
  if (/^https?:\/\//i.test(raw)) return raw;

  try {
    const res = await callProxy('getCertificateAssetUrl', {
      certificateId,
      certificate_id: certificateId,
      filePath: raw,
      pdf_file_path: raw,
    });
    const data = unwrapProxyData(res);
    return data?.url || data?.signedUrl || '';
  } catch {
    return '';
  }
}

function normalizeFields(rawJson) {
  const defaults = [
    {
      tag: '{{student_name}}',
      xPercent: 50,
      yPercent: 54,
      fontSize: 32,
      alignment: 'Center',
    },
    {
      tag: '{{event_title}}',
      xPercent: 50,
      yPercent: 66,
      fontSize: 18,
      alignment: 'Center',
    },
    {
      tag: '{{event_date}}',
      xPercent: 50,
      yPercent: 74,
      fontSize: 15,
      alignment: 'Center',
    },
  ];

  if (!rawJson) return defaults;

  try {
    const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
    if (!Array.isArray(parsed) || parsed.length === 0) return defaults;

    return parsed.map((item) => ({
      tag: String(item?.tag ?? item?.placeholder ?? item?.key ?? '').trim(),
      xPercent: Number(item?.xPercent ?? item?.x ?? 50),
      yPercent: Number(item?.yPercent ?? item?.y ?? 50),
      fontSize: Number(item?.fontSize ?? item?.size ?? 24),
      alignment: String(item?.alignment ?? item?.align ?? 'Center'),
    }));
  } catch {
    return defaults;
  }
}

/**
 * Generates a certificate PDF from `certificate_templates` and records it in `issued_certificates`
 * via Cloudflare Worker proxy actions.
 */
export async function generateCertificateForStudent({
  eventId,
  eventTitle,
  eventDate,
  studentId,
  studentFullName,
}) {
  // 1. Fetch existing certificate & event's saved template via Worker proxy
  const setupRes = await callProxy('getCertificateTemplateForEvent', {
    eventId,
    event_id: eventId,
    studentId,
    student_id: studentId,
  });
  const setupData = unwrapProxyData(setupRes);

  const existingCert = setupData?.existingCertificate || null;
  if (existingCert?.certificate_id) {
    const downloadUrl =
      existingCert.downloadUrl ||
      (await resolveStorageUrl(
        existingCert.pdf_file_path,
        existingCert.certificate_id
      ));
    return {
      ...existingCert,
      downloadUrl,
      pdfBase64: '',
    };
  }

  const certTpl = setupData?.template || null;
  const fields = normalizeFields(certTpl?.placeholder_positions_json);

  const certificateCode = `CERT-${eventId}-${studentId}-${Date.now()
    .toString(36)
    .toUpperCase()}`;
  const formattedDate = formatCertDate(eventDate);
  const cleanName = (studentFullName || 'DWCC Student').trim();

  const tagValues = {
    '{{student_name}}': cleanName,
    '{{event_title}}': eventTitle || eventId,
    '{{event_date}}': formattedDate,
    '{{certificate_code}}': certificateCode,
  };

  // 2. Render certificate onto an HTML5 Canvas (1200x750 landscape)
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 750;
  const ctx = canvas.getContext('2d');

  let drewCustomBg = false;
  const templateSrc =
    setupData?.templateImageUrl ||
    (await resolveStorageUrl(certTpl?.template_file_path));

  if (templateSrc) {
    try {
      const bgImg = await loadImage(templateSrc);
      ctx.drawImage(bgImg, 0, 0, canvas.width, canvas.height);
      drewCustomBg = true;
    } catch (imgErr) {
      console.warn('Could not load custom template background image:', imgErr);
      drewCustomBg = false;
    }
  }

  if (!drewCustomBg) {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#DFD2B5';
    ctx.lineWidth = 18;
    ctx.strokeRect(28, 28, canvas.width - 56, canvas.height - 56);

    ctx.fillStyle = '#1D4B2C';
    ctx.font = 'bold 18px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('DIVINE WORD COLLEGE OF CALAPAN', canvas.width / 2, 130);

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 42px sans-serif';
    ctx.fillText('CERTIFICATE OF PARTICIPATION', canvas.width / 2, 195);

    ctx.fillStyle = '#6B7280';
    ctx.font = '20px sans-serif';
    ctx.fillText(
      'This certificate is proudly awarded to',
      canvas.width / 2,
      265
    );
  }

  // Draw positioned dynamic placeholders
  for (const field of fields) {
    const textToDraw = tagValues[field.tag] ?? field.tag;
    const xPos =
      ((Number.isFinite(field.xPercent) ? field.xPercent : 50) / 100) *
      canvas.width;
    const yPos =
      ((Number.isFinite(field.yPercent) ? field.yPercent : 50) / 100) *
      canvas.height;
    const fontPx = Math.max(
      14,
      Number.isFinite(field.fontSize) ? field.fontSize : 24
    );

    ctx.fillStyle = '#111827';
    ctx.font = `bold ${fontPx}px sans-serif`;
    const alignLower = String(field.alignment || 'Center').toLowerCase();
    ctx.textAlign =
      alignLower === 'left'
        ? 'left'
        : alignLower === 'right'
          ? 'right'
          : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(textToDraw, xPos, yPos);
  }

  // 3. Convert canvas into a landscape PDF base64 string
  const imgDataUrl = canvas.toDataURL('image/png', 0.95);
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: [canvas.width, canvas.height],
  });
  pdf.addImage(imgDataUrl, 'PNG', 0, 0, canvas.width, canvas.height);

  const pdfArrayBuffer = pdf.output('arraybuffer');
  const pdfBase64 = arrayBufferToBase64(pdfArrayBuffer);
  const storagePath = `issued/${eventId}/${studentId}-${certificateCode}.pdf`;

  // 4. Upload PDF & insert `issued_certificates` record via Worker proxy
  const saveRes = await callProxy('saveIssuedCertificateRecord', {
    certificate_code: certificateCode,
    certificateCode,
    event_id: eventId,
    eventId,
    student_id: studentId,
    studentId,
    issued_student_fullname: cleanName,
    studentFullName: cleanName,
    pdf_file_path: storagePath,
    pdfFilePath: storagePath,
    pdf_base64: pdfBase64,
    pdfBase64,
  });

  const savedData = unwrapProxyData(saveRes);
  const certRecord = savedData?.certificate || savedData;

  return {
    ...certRecord,
    downloadUrl:
      savedData?.downloadUrl ||
      (await resolveStorageUrl(
        certRecord?.pdf_file_path || storagePath,
        certRecord?.certificate_id
      )),
    pdfBase64,
  };
}