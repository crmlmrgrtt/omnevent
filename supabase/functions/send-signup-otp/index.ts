import nodemailer from "npm:nodemailer@6.9.10";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const { recipientEmail, fullname, otp, expiresInMinutes = 15 } =
      await req.json();

    if (!recipientEmail || !otp) {
      return new Response(
        JSON.stringify({ success: false, error: "Missing recipientEmail or otp" }),
        {
          status: 400,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        }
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

    const safeName = fullname || "DWCC Student";

    await transporter.sendMail({
      from: `"OmnEvent DWCC" <${gmailUser}>`,
      to: recipientEmail,
      subject: "Verify Your Account — OmnEvent OTP Code",
      html: `
        <div style="font-family: Arial, sans-serif; line-height: 1.6; color: #111827;">
          <p>Hi ${safeName},</p>
          <p>Use the One-Time Password (OTP) below to activate your OmnEvent account:</p>
          <p style="margin: 20px 0;">
            <span style="display: inline-block; padding: 12px 24px; background-color: #1D4B2C; color: #ffffff; font-size: 22px; font-weight: 700; letter-spacing: 6px; border-radius: 8px;">
              ${otp}
            </span>
          </p>
          <p style="font-size: 13px; color: #4b5563;">
            This OTP expires in <strong>${expiresInMinutes} minutes</strong>. If you did not request this account, you can ignore this email.
          </p>
        </div>
      `,
    });

    return new Response(
      JSON.stringify({ success: true, status: "Sent" }),
      {
        status: 200,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to send OTP email";
    return new Response(
      JSON.stringify({ success: false, error: message }),
      {
        status: 500,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      }
    );
  }
});