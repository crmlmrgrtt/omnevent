import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import nodemailer from "npm:nodemailer@6.9.10";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

const DEFAULT_CERTIFICATE_MESSAGE =
  "Congratulations {{student_name}}! Thank you for participating in {{event_title}} on {{event_date}}. Your certificate is ready with verification code {{certificate_code}}.";

function base64ToUint8Array(base64Input: string): Uint8Array {
  const clean = String(base64Input || "")
    .replace(/^data:[^;]+;base64,/i, "")
    .replace(/\s+/g, "")
    .trim();
  if (!clean) return new Uint8Array(0);

  const binaryStr = atob(clean);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDeliveryMessage(
  rawTemplate: string,
  vars: {
    studentName: string;
    eventTitle: string;
    eventDate: string;
    certificateCode: string;
    departmentName?: string;
  }
): string {
  const source = String(rawTemplate || "").trim() || DEFAULT_CERTIFICATE_MESSAGE;
  return source
    .replace(/\{\{\s*student_name\s*\}\}/gi, vars.studentName)
    .replace(/\{\{\s*fullname\s*\}\}/gi, vars.studentName)
    .replace(/\{\{\s*event_title\s*\}\}/gi, vars.eventTitle)
    .replace(/\{\{\s*event_date\s*\}\}/gi, vars.eventDate)
    .replace(/\{\{\s*certificate_code\s*\}\}/gi, vars.certificateCode)
    .replace(/\{\{\s*department_name\s*\}\}/gi, vars.departmentName || "DWCC");
}

function formatEventDateDisplay(rawDate: unknown): string {
  const value = String(rawDate ?? "").trim();
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const dt = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        timeZone: "Asia/Manila",
      });
    }
  }
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "Asia/Manila",
  });
}

function detectMimeAndExt(
  bytes: Uint8Array,
  hintedMime = "",
  hintedPathOrUrl = ""
): { mimeType: string; ext: "pdf" | "png" } {
  const mimeLower = hintedMime.toLowerCase();
  const pathLower = hintedPathOrUrl.toLowerCase();

  const isPngHeader =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;

  if (
    mimeLower.includes("png") ||
    /\.png(\?|$)/i.test(pathLower) ||
    isPngHeader
  ) {
    return { mimeType: "image/png", ext: "png" };
  }

  return { mimeType: "application/pdf", ext: "pdf" };
}

async function fetchWithTimeout(
  url: string,
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  let certificateId: number | string | undefined;

  try {
    const body = await req.json();
    certificateId = body?.certificate_id ?? body?.certificateId;

    const {
      event_id,
      eventId,
      student_id,
      studentId,
      recipient_email,
      recipientEmail,
      student_name,
      studentName,
      event_title,
      eventTitle,
      event_date,
      eventDate,
      certificate_code,
      certificateCode,
      certificate_url,
      certificateUrl,
      certificate_message,
      certificateMessage,
      email_body,
      pdf_base64,
      pdfBase64,
      pdf_file_path,
      pdfFilePath,
    } = body;

    const resolvedEventId = String(event_id ?? eventId ?? "").trim();
    const resolvedStudentId = Number(student_id ?? studentId ?? 0) || null;

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceRoleKey) {
      throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
    }
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    let certRow: Record<string, unknown> | null = null;
    if (certificateId) {
      const { data } = await supabaseAdmin
        .from("issued_certificates")
        .select(
          "certificate_id, certificate_code, event_id, student_id, issued_student_fullname, pdf_file_path, email_dispatch_status"
        )
        .eq("certificate_id", certificateId)
        .maybeSingle();
      certRow = data;
    } else if (resolvedEventId && resolvedStudentId) {
      const { data } = await supabaseAdmin
        .from("issued_certificates")
        .select(
          "certificate_id, certificate_code, event_id, student_id, issued_student_fullname, pdf_file_path, email_dispatch_status"
        )
        .eq("event_id", resolvedEventId)
        .eq("student_id", resolvedStudentId)
        .order("certificate_id", { ascending: false })
        .limit(1)
        .maybeSingle();
      certRow = data;
      if (certRow?.certificate_id) {
        certificateId = certRow.certificate_id as number;
      }
    }

    const effectiveEventId =
      resolvedEventId || String(certRow?.event_id ?? "").trim();
    const effectiveStudentId =
      resolvedStudentId || Number(certRow?.student_id ?? 0) || null;

    let toEmail = String(recipient_email || recipientEmail || "")
      .trim()
      .toLowerCase();
    let resolvedStudentName = String(
      student_name || studentName || certRow?.issued_student_fullname || ""
    ).trim();

    if ((!toEmail || !resolvedStudentName) && effectiveStudentId) {
      const { data: userRow } = await supabaseAdmin
        .from("users")
        .select("email, fullname, first_name, last_name")
        .eq("user_id", effectiveStudentId)
        .maybeSingle();

      if (!toEmail && userRow?.email) {
        toEmail = String(userRow.email).trim().toLowerCase();
      }
      if (!resolvedStudentName && userRow) {
        resolvedStudentName =
          String(userRow.fullname || "").trim() ||
          `${userRow.first_name || ""} ${userRow.last_name || ""}`.trim();
      }
    }

    if (!toEmail) {
      throw new Error("Recipient email is missing.");
    }

    let resolvedEventTitle = String(event_title || eventTitle || "").trim();
    let resolvedEventDate = formatEventDateDisplay(event_date || eventDate);

    if (!resolvedEventTitle && effectiveEventId) {
      const { data: eventRow } = await supabaseAdmin
        .from("events")
        .select("title")
        .eq("event_id", effectiveEventId)
        .maybeSingle();
      if (eventRow?.title) {
        resolvedEventTitle = String(eventRow.title);
      }
    }

    if (!resolvedEventDate && effectiveEventId) {
      const { data: clearanceRow } = await supabaseAdmin
        .from("facility_clearances")
        .select("event_date, start_time")
        .eq("event_id", effectiveEventId)
        .order("clearance_id", { ascending: false })
        .limit(1)
        .maybeSingle();
      resolvedEventDate = formatEventDateDisplay(
        clearanceRow?.event_date || clearanceRow?.start_time || ""
      );
    }

    let rawCustomMessage = String(
      certificate_message ?? certificateMessage ?? email_body ?? ""
    ).trim();

    if (!rawCustomMessage && effectiveEventId) {
      const { data: tplRow } = await supabaseAdmin
        .from("certificate_templates")
        .select("delivery_message")
        .eq("event_id", effectiveEventId)
        .order("cert_template_id", { ascending: false })
        .limit(1)
        .maybeSingle();
      rawCustomMessage = String(tplRow?.delivery_message ?? "").trim();
    }

    const finalCode = String(
      certificate_code ||
        certificateCode ||
        certRow?.certificate_code ||
        "VERIFIED"
    ).trim();
    const rawUrl = String(certificate_url || certificateUrl || "").trim();
    const finalUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : "";
    const safeName = resolvedStudentName || "DWCC Student";
    const safeEvent = resolvedEventTitle || effectiveEventId || "DWCC Event";
    const safeDate = resolvedEventDate || "Event Date";

    const interpolatedMessage = formatDeliveryMessage(rawCustomMessage, {
      studentName: safeName,
      eventTitle: safeEvent,
      eventDate: safeDate,
      certificateCode: finalCode,
      departmentName: "DWCC",
    });
    const formattedMessageHtml = escapeHtml(interpolatedMessage).replace(
      /\r?\n/g,
      "<br />"
    );

    // Resolve attachment binary bytes:
    // 1. Supabase Storage bucket using pdf_file_path / certRow.pdf_file_path
    // 2. pdf_base64 / pdfBase64 in request body
    // 3. certificate_url / certificateUrl download
    let attachmentBytes = new Uint8Array(0);
    let attachmentMeta: { mimeType: string; ext: "pdf" | "png" } = {
      mimeType: "application/pdf",
      ext: "pdf",
    };

    const storagePath = String(
      pdf_file_path ?? pdfFilePath ?? certRow?.pdf_file_path ?? ""
    ).trim();

    if (storagePath && !/^https?:\/\//i.test(storagePath)) {
      for (const bucket of ["issued-certificates", "event-banners"]) {
        const cleanPath = storagePath.replace(
          new RegExp(`^${bucket}/+`, "i"),
          ""
        );
        const { data: blobData, error: dlErr } = await supabaseAdmin.storage
          .from(bucket)
          .download(cleanPath);
        if (!dlErr && blobData) {
          const buf = new Uint8Array(await blobData.arrayBuffer());
          if (buf.length > 0) {
            attachmentBytes = buf;
            attachmentMeta = detectMimeAndExt(
              buf,
              blobData.type || "",
              cleanPath
            );
            break;
          }
        }
      }
    }

    const rawBase64Input = String(pdf_base64 ?? pdfBase64 ?? "").trim();
    if (attachmentBytes.length === 0 && rawBase64Input) {
      const dataUrlMime =
        rawBase64Input.match(/^data:([^;]+);base64,/i)?.[1] || "";
      const decoded = base64ToUint8Array(rawBase64Input);
      if (decoded.length > 0) {
        attachmentBytes = decoded;
        attachmentMeta = detectMimeAndExt(
          decoded,
          dataUrlMime,
          storagePath || finalUrl
        );
      }
    }

    if (attachmentBytes.length === 0 && finalUrl) {
      try {
        const fileRes = await fetchWithTimeout(finalUrl, 8000);
        if (fileRes.ok) {
          const buf = new Uint8Array(await fileRes.arrayBuffer());
          if (buf.length > 0) {
            attachmentBytes = buf;
            attachmentMeta = detectMimeAndExt(
              buf,
              fileRes.headers.get("content-type") || "",
              finalUrl
            );
          }
        }
      } catch (fetchErr) {
        console.error(
          "Could not fetch certificate file from URL for attachment:",
          fetchErr
        );
      }
    }

    const safeFilePrefix = finalCode.replace(/[^a-zA-Z0-9_-]/g, "_");
    const hasAttachment = attachmentBytes.length > 0;
    const attachments = hasAttachment
      ? [
          {
            filename: `${safeFilePrefix}.${attachmentMeta.ext}`,
            content: attachmentBytes,
            contentType: attachmentMeta.mimeType,
            contentDisposition: "attachment",
          },
        ]
      : [];

    const gmailUser = Deno.env.get("GMAIL_USER");
    const gmailPass = Deno.env.get("GMAIL_APP_PASSWORD");
    if (!gmailUser || !gmailPass) {
      throw new Error("Missing GMAIL_USER or GMAIL_APP_PASSWORD secret.");
    }

    const transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      auth: {
        user: gmailUser,
        pass: gmailPass,
      },
    });

    const plainTextLocation = finalUrl
      ? `Certificate Link: ${finalUrl}`
      : hasAttachment
        ? "Your certificate is attached and can also be viewed in your OmnEvent Student Certificate Portfolio."
        : "View and download your certificate anytime in your OmnEvent Student Certificate Portfolio.";

    const htmlLocationBlock = finalUrl
      ? `<p><a href="${escapeHtml(finalUrl)}" target="_blank" rel="noopener noreferrer">View / Download Your Certificate</a></p>`
      : hasAttachment
        ? `<p>Your certificate is attached as a ${attachmentMeta.ext.toUpperCase()} file and can also be viewed in your OmnEvent Student Certificate Portfolio.</p>`
        : "<p>You can view and download your certificate anytime in your OmnEvent Student Certificate Portfolio.</p>";

    const plainTextBody = [
      interpolatedMessage,
      "",
      `Recipient: ${safeName}`,
      `Event: ${safeEvent}`,
      `Verification Code: ${finalCode}`,
      hasAttachment
        ? `Attachment: ${safeFilePrefix}.${attachmentMeta.ext}`
        : "",
      plainTextLocation,
    ]
      .filter(Boolean)
      .join("\n");

    await transporter.sendMail({
      from: `"OmnEvent DWCC" <${gmailUser}>`,
      to: toEmail,
      subject: `Certificate of Participation: ${safeEvent}`,
      text: plainTextBody,
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
          <p>${formattedMessageHtml}</p>
          <p><strong>Recipient:</strong> ${escapeHtml(safeName)}</p>
          <p><strong>Event:</strong> ${escapeHtml(safeEvent)}</p>
          <p><strong>Verification Code:</strong> <code>${escapeHtml(finalCode)}</code></p>
          ${
            hasAttachment
              ? `<p><strong>Attached File:</strong> ${escapeHtml(`${safeFilePrefix}.${attachmentMeta.ext}`)}</p>`
              : ""
          }
          ${htmlLocationBlock}
        </div>
      `,
      attachments,
    });

    if (certificateId) {
      await supabaseAdmin
        .from("issued_certificates")
        .update({ email_dispatch_status: "Sent" })
        .eq("certificate_id", certificateId);
    }

    return new Response(
      JSON.stringify({
        success: true,
        emailSent: true,
        recipientEmail: toEmail,
        certificate_code: finalCode,
        email_dispatch_status: "Sent",
        attached: hasAttachment,
        attachment_bytes: attachmentBytes.length,
        attachment_filename: hasAttachment ? attachments[0].filename : null,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("generate-certificate error:", message);

    if (certificateId) {
      try {
        const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
        const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
        if (supabaseUrl && serviceRoleKey) {
          const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
          await supabaseAdmin
            .from("issued_certificates")
            .update({ email_dispatch_status: "Failed" })
            .eq("certificate_id", certificateId);
        }
      } catch {
        // Ignore secondary update error
      }
    }

    return new Response(
      JSON.stringify({
        success: false,
        emailSent: false,
        email_dispatch_status: "Failed",
        emailError: message,
        error: message,
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 400,
      }
    );
  }
});