import OpenAI from 'openai';

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

// Gap: anyone on the internet can call this, as often as they like.
export async function POST(req: Request) {
  const { question } = await req.json();
  const answer = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: question }],
  });
  return Response.json({ answer: answer.choices[0].message.content });
}
