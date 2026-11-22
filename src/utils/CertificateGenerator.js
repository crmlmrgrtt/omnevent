import { jsPDF } from 'jspdf';
import { supabase } from '../lib/supabaseClient';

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

async function resolveStorageUrl(filePath) {
  if (!filePath) return '';
  const raw = String(filePath).trim();
  if (/^https?:\/\//i.test(raw)) return raw;

  for (const bucket of ['issued-certificates', 'event-banners']) {
    const { data, error } = await supabase.storage
      .from(bucket)
      .createSignedUrl(raw, 60 * 60 * 24 * 7);
    if (!error && data?.signedUrl) {
      return data.signedUrl;
    }
  }

  return '';
}

/**
 * Generates a certificate PDF from `certificate_templates` and records it in `issued_certificates`.
 * Keeps `pdf_file_path` as a short relative path (`issued/...pdf`) to stay within VARCHAR(255),
 * while returning `downloadUrl` and `pdfBase64` for immediate email dispatch.
 */
export async function generateCertificateForStudent({
  eventId,
  eventTitle,
  eventDate,
  studentId,
  studentFullName,
}) {
  // 1. Return existing issued certificate if already generated for this student & event
  const { data: existingCert } = await supabase
    .from('issued_certificates')
    .select('certificate_id, certificate_code, pdf_file_path, email_dispatch_status')
    .eq('event_id', eventId)
    .eq('student_id', studentId)
    .maybeSingle();

  if (existingCert) {
    const downloadUrl = await resolveStorageUrl(existingCert.pdf_file_path);
    return {
      ...existingCert,
      downloadUrl,
      pdfBase64: '',
    };
  }

  // 2. Fetch event's saved certificate template layout
  const { data: certTpl } = await supabase
    .from('certificate_templates')
    .select('template_file_path, placeholder_positions_json')
    .eq('event_id', eventId)
    .maybeSingle();

  let fields = [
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

  if (certTpl?.placeholder_positions_json) {
    try {
      const parsed = JSON.parse(certTpl.placeholder_positions_json);
      if (Array.isArray(parsed) && parsed.length > 0) {
        fields = parsed;
      }
    } catch {
      // Keep default fields if JSON is malformed
    }
  }

  const certificateCode = `CERT-${eventId}-${studentId}-${Date.now().toString(36).toUpperCase()}`;
  const formattedDate = formatCertDate(eventDate);
  const cleanName = (studentFullName || 'DWCC Student').trim();

  const tagValues = {
    '{{student_name}}': cleanName,
    '{{event_title}}': eventTitle || eventId,
    '{{event_date}}': formattedDate,
    '{{certificate_code}}': certificateCode,
  };

  // 3. Render certificate onto an HTML5 Canvas (1200x750 landscape)
  const canvas = document.createElement('canvas');
  canvas.width = 1200;
  canvas.height = 750;
  const ctx = canvas.getContext('2d');

  let drewCustomBg = false;
  const templateSrc = certTpl?.template_file_path || '';
  if (/^https?:\/\//i.test(templateSrc)) {
    try {
      const bgImg = await loadImage(templateSrc);
      ctx.drawImage(bgImg, 0, 0, canvas.width, canvas.height);
      drewCustomBg = true;
    } catch {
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
    ctx.fillText('This certificate is proudly awarded to', canvas.width / 2, 265);
  }

  // Draw positioned dynamic placeholders
  for (const field of fields) {
    const textToDraw = tagValues[field.tag] ?? field.tag;
    const xPos = ((Number(field.xPercent) || 50) / 100) * canvas.width;
    const yPos = ((Number(field.yPercent) || 50) / 100) * canvas.height;
    const fontPx = Math.max(14, Number(field.fontSize) || 24);

    ctx.fillStyle = '#111827';
    ctx.font = `bold ${fontPx}px sans-serif`;
    ctx.textAlign =
      field.alignment === 'Left'
        ? 'left'
        : field.alignment === 'Right'
        ? 'right'
        : 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(textToDraw, xPos, yPos);
  }

  // 4. Convert canvas into a landscape PDF Blob & base64 string
  const imgDataUrl = canvas.toDataURL('image/png', 0.95);
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: [canvas.width, canvas.height],
  });
  pdf.addImage(imgDataUrl, 'PNG', 0, 0, canvas.width, canvas.height);

  const pdfBlob = pdf.output('blob');
  const pdfDataUri = pdf.output('datauristring');
  const pdfBase64 = pdfDataUri.includes(',') ? pdfDataUri.split(',')[1] : '';

  const storagePath = `issued/${eventId}/${studentId}-${certificateCode}.pdf`;
  let downloadUrl = '';

  const { error: issuedBucketErr } = await supabase.storage
    .from('issued-certificates')
    .upload(storagePath, pdfBlob, {
      contentType: 'application/pdf',
      upsert: true,
    });

  if (!issuedBucketErr) {
    const { data: signedData } = await supabase.storage
      .from('issued-certificates')
      .createSignedUrl(storagePath, 60 * 60 * 24 * 7);
    downloadUrl = signedData?.signedUrl || '';
  } else {
    console.error('issued-certificates upload error:', issuedBucketErr);

    const { error: fallbackUploadErr } = await supabase.storage
      .from('event-banners')
      .upload(storagePath, pdfBlob, {
        contentType: 'application/pdf',
        upsert: true,
      });

    if (!fallbackUploadErr) {
      const { data: pubData } = supabase.storage
        .from('event-banners')
        .getPublicUrl(storagePath);
      downloadUrl = pubData?.publicUrl || '';
    } else {
      console.error('event-banners fallback upload error:', fallbackUploadErr);
      throw new Error(
        `Failed to upload certificate PDF: ${issuedBucketErr.message || fallbackUploadErr.message}`
      );
    }
  }

  // 5. Insert record into `issued_certificates` using the short `storagePath`
  const { data: insertedCert, error: insertErr } = await supabase
    .from('issued_certificates')
    .insert({
      certificate_code: certificateCode,
      event_id: eventId,
      student_id: studentId,
      issued_student_fullname: cleanName,
      pdf_file_path: storagePath,
      email_dispatch_status: 'Pending',
    })
    .select('certificate_id, certificate_code, pdf_file_path, email_dispatch_status')
    .single();

  if (insertErr) throw insertErr;

  return {
    ...insertedCert,
    downloadUrl,
    pdfBase64,
  };
}