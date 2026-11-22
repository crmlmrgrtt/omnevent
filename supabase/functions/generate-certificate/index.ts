import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import nodemailer from "npm:nodemailer@6.9.10";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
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
      student_id,
      recipient_email,
      recipientEmail,
      student_name,
      studentName,
      event_title,
      eventTitle,
      certificate_code,
      certificateCode,
      certificate_url,
      certificateUrl,
      pdf_base64,
      pdfBase64,
    } = body;

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    let certRow: Record<string, unknown> | null = null;
    if (certificateId) {
      const { data } = await supabaseAdmin
        .from("issued_certificates")
        .select("certificate_id, certificate_code, issued_student_fullname, pdf_file_path, email_dispatch_status")
        .eq("certificate_id", certificateId)
        .maybeSingle();
      certRow = data;
    } else if (event_id && student_id) {
      const { data } = await supabaseAdmin
        .from("issued_certificates")
        .select("certificate_id, certificate_code, issued_student_fullname, pdf_file_path, email_dispatch_status")
        .eq("event_id", event_id)
        .eq("student_id", student_id)
        .order("certificate_id", { ascending: false })
        .limit(1)
        .maybeSingle();
      certRow = data;
      if (certRow?.certificate_id) {
        certificateId = certRow.certificate_id as number;
      }
    }

    let toEmail = String(recipient_email || recipientEmail || "").trim();
    let resolvedStudentName = String(
      student_name || studentName || certRow?.issued_student_fullname || ""
    ).trim();

    if ((!toEmail || !resolvedStudentName) && student_id) {
      const { data: userRow } = await supabaseAdmin
        .from("users")
        .select("email, first_name, last_name")
        .eq("user_id", student_id)
        .maybeSingle();

      if (!toEmail && userRow?.email) {
        toEmail = String(userRow.email).trim();
      }
      if (!resolvedStudentName && userRow) {
        resolvedStudentName = `${userRow.first_name || ""} ${userRow.last_name || ""}`.trim();
      }
    }

    if (!toEmail) {
      throw new Error("Recipient email is missing.");
    }

    let resolvedEventTitle = String(event_title || eventTitle || "").trim();
    if (!resolvedEventTitle && event_id) {
      const { data: eventRow } = await supabaseAdmin
        .from("events")
        .select("title")
        .eq("event_id", event_id)
        .maybeSingle();
      resolvedEventTitle = String(eventRow?.title || event_id);
    }

    const finalCode = String(
      certificate_code || certificateCode || certRow?.certificate_code || "VERIFIED"
    );
    const finalUrl = String(
      certificate_url || certificateUrl || ""
    ).trim();
    const safeName = resolvedStudentName || "DWCC Student";
    const safeEvent = resolvedEventTitle || "DWCC Event";

    let attachmentBase64 = String(pdf_base64 || pdfBase64 || "").trim();
    if (!attachmentBase64 && /^https?:\/\//i.test(finalUrl)) {
      try {
        const fileRes = await fetch(finalUrl);
        if (fileRes.ok) {
          const buf = new Uint8Array(await fileRes.arrayBuffer());
          attachmentBase64 = uint8ToBase64(buf);
        }
      } catch (fetchErr) {
        console.error("Could not fetch certificate file for attachment:", fetchErr);
      }
    }

    const attachments = attachmentBase64
      ? [
          {
            filename: `${finalCode}.pdf`,
            content: attachmentBase64,
            encoding: "base64",
            contentType: "application/pdf",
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
      auth: {
        user: gmailUser,
        pass: gmailPass,
      },
    });

    await transporter.sendMail({
      from: `"OmnEvent DWCC" <${gmailUser}>`,
      to: toEmail,
      subject: `Certificate of Participation: ${safeEvent}`,
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
          <h2>Congratulations, ${safeName}!</h2>
          <p>Thank you for attending and completing the evaluation for <strong>${safeEvent}</strong>.</p>
          <p><strong>Verification Code:</strong> <code>${finalCode}</code></p>
          ${
            /^https?:\/\//i.test(finalUrl)
              ? `<p><a href="${finalUrl}" target="_blank" rel="noopener noreferrer">View / Download Your Certificate</a></p>`
              : "<p>Your certificate is attached as a PDF and can also be viewed in your OmnEvent Student Certificate Portfolio.</p>"
          }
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
        certificate_code: finalCode,
        email_dispatch_status: "Sent",
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 }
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
      JSON.stringify({ success: false, email_dispatch_status: "Failed", error: message }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 }
    );
  }
});