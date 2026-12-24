import OpenAI from 'openai';
import { currentUser } from '../../../lib/supabase';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Gap: the user is checked, but nothing stops one account calling this in a loop.
export async function POST(req: Request) {
  const user = await currentUser(req);
  if (!user) return new Response('Sign in first', { status: 401 });
  const { days } = await req.json();
  const plan = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    max_tokens: 2000,
    messages: [{ role: 'user', content: `Plan meals for ${days} days` }],
  });
  return Response.json({ plan: plan.choices[0].message.content });
}
