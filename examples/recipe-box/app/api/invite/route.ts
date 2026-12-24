import { Resend } from 'resend';

const resend = new Resend(process.env.RESEND_API_KEY);

// Gap: a public form that sends email with no limit.
export async function POST(req: Request) {
  const { email } = await req.json();
  await resend.emails.send({ from: 'hello@recipe-box.example', to: email, subject: 'Join my recipe box', html: '<p>Come and cook.</p>' });
  return Response.json({ ok: true });
}
