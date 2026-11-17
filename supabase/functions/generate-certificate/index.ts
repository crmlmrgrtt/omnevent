import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import { PDFDocument, rgb, StandardFonts } from "https://esm.sh/pdf-lib@1.17.1";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { event_id, student_id } = await req.json();

    // Initialize Admin client using Supabase service_role key
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    // 1. Fetch Student, Event, and Certificate Template metadata
    const [{ data: student }, { data: event }, { data: certTemplate }] = await Promise.all([
      supabaseAdmin.from("users").select("*").eq("user_id", student_id).single(),
      supabaseAdmin.from("events").select("*").eq("event_id", event_id).single(),
      supabaseAdmin.from("certificate_templates").select("*").eq("event_id", event_id).single(),
    ]);

    if (!student || !event || !certTemplate) {
      throw new Error("Missing student, event, or certificate template configuration.");
    }

    const fullName = `${student.first_name} ${student.last_name}`.toUpperCase();
    const certCode = `CERT-${event_id}-${student.dwcc_id_number}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

    // 2. Download base PDF template from private 'certificate-templates' bucket
    const { data: templateBlob, error: downloadError } = await supabaseAdmin.storage
      .from("certificate-templates")
      .download(certTemplate.template_file_path);

    if (downloadError) throw downloadError;

    // 3. Render dynamic student name and verification code onto PDF
    const pdfBytes = await templateBlob.arrayBuffer();
    const pdfDoc = await PDFDocument.load(pdfBytes);
    const pages = pdfDoc.getPages();
    const firstPage = pages[0];
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const coords = JSON.parse(certTemplate.placeholder_positions_json || '{"nameX":250,"nameY":300,"codeX":50,"codeY":40}');

    firstPage.drawText(fullName, {
      x: coords.nameX ?? 250,
      y: coords.nameY ?? 300,
      size: coords.fontSize ?? 26,
      font: fontBold,
      color: rgb(0.1, 0.1, 0.1),
    });

    firstPage.drawText(`Verification Code: ${certCode}`, {
      x: coords.codeX ?? 50,
      y: coords.codeY ?? 40,
      size: 10,
      font: fontRegular,
      color: rgb(0.35, 0.35, 0.35),
    });

    const finalPdfBytes = await pdfDoc.save();
    const outputFilePath = `${event_id}/${certCode}.pdf`;

    // 4. Insert record into 'issued_certificates' FIRST (triggers trg_gate_issued_certificates check)
    const { data: issuedRecord, error: insertError } = await supabaseAdmin
      .from("issued_certificates")
      .insert({
        certificate_code: certCode,
        event_id,
        student_id,
        issued_student_fullname: fullName,
        pdf_file_path: outputFilePath,
        email_dispatch_status: "Pending",
      })
      .select()
      .single();

    if (insertError) throw insertError;

    // 5. Upload finalized PDF to private 'issued-certificates' bucket
    const { error: uploadError } = await supabaseAdmin.storage
      .from("issued-certificates")
      .upload(outputFilePath, finalPdfBytes, {
        contentType: "application/pdf",
        upsert: true,
      });

    if (uploadError) throw uploadError;

    // 6. Generate 7-day Signed URL & Dispatch Email via Resend API
    const { data: signedUrlData } = await supabaseAdmin.storage
      .from("issued-certificates")
      .createSignedUrl(outputFilePath, 60 * 60 * 24 * 7);

    const resendApiKey = Deno.env.get("RESEND_API_KEY");
    let dispatchStatus = "Failed";

    if (resendApiKey && signedUrlData?.signedUrl) {
      const emailRes = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: "OmnEvent DWCC <onboarding@resend.dev>",
          to: [student.email],
          subject: `Certificate of Participation: ${event.title}`,
          html: `
            <h2>Congratulations, ${student.first_name}!</h2>
            <p>Thank you for attending <strong>${event.title}</strong> and completing the post-event evaluation.</p>
            <p><strong>Verification Code:</strong> ${certCode}</p>
            <p><a href="${signedUrlData.signedUrl}">Download Your Official Certificate (PDF)</a></p>
            <p>You can also access all your certificates anytime in your OmnEvent Student Certificate Portfolio.</p>
          `,
        }),
      });

      if (emailRes.ok) dispatchStatus = "Sent";
    }

    // 7. Update email_dispatch_status
    await supabaseAdmin
      .from("issued_certificates")
      .update({ email_dispatch_status: dispatchStatus })
      .eq("certificate_id", issuedRecord.certificate_id);

    return new Response(
      JSON.stringify({ success: true, certificate_code: certCode, email_dispatch_status: dispatchStatus }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ success: false, error: error.message }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 400 }
    );
  }
});