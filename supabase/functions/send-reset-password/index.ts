import nodemailer from "npm:nodemailer@6.9.10";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { recipientEmail, fullname, resetLink, isNewAccount } = await req.json();

    if (!recipientEmail || !resetLink) {
      return new Response(
        JSON.stringify({ success: false, error: "Missing recipientEmail or resetLink" }),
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

    const safeName = fullname || "DWCC User";
    const subject = isNewAccount
      ? "Set Your Password — OmnEvent Account Created"
      : "Reset Your Password — OmnEvent";

    const introText = isNewAccount
      ? "An OmnEvent account has been created for you. Please set or change your password before signing in:"
      : "We received a request to reset your OmnEvent password. Click the button below to choose a new password:";

    await transporter.sendMail({
      from: `"OmnEvent DWCC" <${gmailUser}>`,
      to: recipientEmail,
      subject,
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
          <p>Hi ${safeName},</p>
          <p>${introText}</p>
          <p style="margin: 20px 0;">
            <a
              href="${resetLink}"
              target="_blank"
              rel="noopener noreferrer"
              style="display: inline-block; padding: 10px 18px; background-color: #0A400C; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600;"
            >
              Set / Change Password
            </a>
          </p>
          <p style="font-size: 13px; color: #4b5563;">
            <strong>Password requirements:</strong> At least 8 characters, including at least one number and one special character.
          </p>
          <p style="font-size: 12px; color: #6b7280;">
            If the button does not work, copy and paste this link into your browser:<br />
            ${resetLink}
          </p>
        </div>
      `,
    });

    return new Response(
      JSON.stringify({ success: true, status: "Sent" }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to send password email";
    return new Response(
      JSON.stringify({ success: false, error: message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});