// Transactional email hook (password reset). Configure ONE provider:
//   Resend:  RESEND_API_KEY + EMAIL_FROM (a verified sender/domain)
// Without a provider the reset link cannot be delivered; we log that fact
// (never the link itself) so the misconfiguration is visible in server logs.
export async function sendEmail({ to, subject, text }) {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!key || !from) {
    console.error("email not configured: set RESEND_API_KEY and EMAIL_FROM; dropping mail");
    return false;
  }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject, text }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) {
    console.error("email send failed", r.status);
    return false;
  }
  return true;
}
