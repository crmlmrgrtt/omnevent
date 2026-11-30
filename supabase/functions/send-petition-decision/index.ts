import nodemailer from "npm:nodemailer@6.9.10";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const {
      recipientEmail,
      recipientName,
      dwcc_id_number,
      decision,
      accessWindow,
      rejectionReason,
      subject,
      messageBody,
    } = await req.json();

    if (!recipientEmail || !decision) {
      return new Response(
        JSON.stringify({ success: false, error: "Missing recipientEmail or decision" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const gmailUser = Deno.env.get("GMAIL_USER");
    const gmailPass = Deno.env.get("GMAIL_APP_PASSWORD");

    if (!gmailUser || !gmailPass) {
      throw new Error("Missing GMAIL_USER or GMAIL_APP_PASSWORD secret");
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

    const isApproved = decision === "Approved";
    const safeName = escapeHtml(recipientName || "DWCC Alumnus/Alumna");
    const safeId = dwcc_id_number ? ` (${escapeHtml(dwcc_id_number)})` : "";
    const emailSubject =
      subject ||
      (isApproved
        ? "DWCC Account Petition Approved — 7-Day Certificate Access"
        : "DWCC Account Petition Update — Request Rejected");

    const htmlBody = messageBody
      ? `<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827; white-space: pre-line;">${escapeHtml(messageBody)}</div>`
      : isApproved
        ? `
          <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
            <p>Hello ${safeName}${safeId},</p>
            <p>Your petition for temporary account access has been <strong>APPROVED</strong> by the Information Systems &amp; Security Office (ISSO).</p>
            ${accessWindow ? `<p><strong>Access Window:</strong> ${escapeHtml(accessWindow)}</p>` : ""}
            <p><strong>Scope:</strong> Read-only access to your existing certificates only. Event registration, profile edits, and new submissions remain disabled.</p>
            <p style="color: #6b7280; font-size: 13px;">— DWCC Information Systems &amp; Security Office (ISSO)</p>
          </div>
        `
        : `
          <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
            <p>Hello ${safeName}${safeId},</p>
            <p>Your petition for temporary account access has been <strong>REJECTED</strong> by the Information Systems &amp; Security Office (ISSO).</p>
            ${rejectionReason ? `<p><strong>Reason:</strong> ${escapeHtml(rejectionReason)}</p>` : ""}
            <p>No temporary read-only certificate access was granted for this request.</p>
            <p style="color: #6b7280; font-size: 13px;">— DWCC Information Systems &amp; Security Office (ISSO)</p>
          </div>
        `;

    await transporter.sendMail({
      from: `"OmnEvent DWCC" <${gmailUser}>`,
      to: recipientEmail,
      subject: emailSubject,
      html: htmlBody,
      text: messageBody || undefined,
    });

    return new Response(
      JSON.stringify({ success: true, status: "Sent" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to send petition email";
    return new Response(
      JSON.stringify({ success: false, error: message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});