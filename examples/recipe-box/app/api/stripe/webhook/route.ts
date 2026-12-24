import { createClient } from '@supabase/supabase-js';

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

// Gap: the event is trusted without checking that the payment provider signed it.
export async function POST(req: Request) {
  const event = await req.json();
  if (event.type === 'checkout.session.completed') {
    await admin.from('profiles').update({ paid: true }).eq('id', event.data.object.client_reference_id);
  }
  return Response.json({ received: true });
}
