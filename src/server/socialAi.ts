// AI writing help for Fire Counsel Social, everywhere in the product.
// Primary path: the same Fire Counsel AI engine the Student workspace already
// uses (AI_API_KEY / VICTORIOUS_API_KEY, AI_BASE_URL). If no key is configured
// or the engine fails, we fall back to deterministic local helpers in
// src/shared/socialLogic.ts so students always get grammar help, ideas and
// outlines — even offline or in a local preview. The response says which
// path answered (`mode: 'ai' | 'local'`), and local grammar fixes list the
// changes they made.
import type { AIRouterEnv } from './aiRouter.ts';
import {
  draftPostLocal, expandLocal, explainLocal, fixGrammarLocal, generateIdeasLocal,
  generateOutlineLocal, generateTitlesLocal, improveLocal, shortenLocal,
  suggestHashtags, summarizeLocal, writeBioLocal,
} from '../shared/socialLogic.ts';
import type { SocialAiAction, SocialAiRequest, SocialAiResponse } from '../shared/socialTypes.ts';
import { sanitizeUntrustedText } from './security.ts';

const SYSTEM =
  'You are the Fire Counsel writing assistant inside a student social network for Nigerian law students. ' +
  'Help with grammar, clarity, structure and ideas. Keep legal accuracy: never invent cases, sections or citations; ' +
  'phrase uncertain points as questions for the student. Be concise and encouraging. Reply with plain text only, no markdown fences.';

const ACTION_INSTRUCTIONS: Record<SocialAiAction, string> = {
  grammar: 'Fix grammar, spelling, punctuation and clarity. Return ONLY the corrected text. Preserve the writer\'s meaning and voice.',
  improve: 'Rewrite to be clearer, stronger and more professional, keeping the same meaning. Return ONLY the rewritten text.',
  shorten: 'Shorten the text while keeping every key point. Return ONLY the shorter text.',
  expand: 'Expand the draft into a fuller, well-structured piece: keep the ideas, add transitions and a closing line. Return ONLY the expanded text.',
  ideas: 'Give a numbered list of 6 concrete social-media post/article ideas for law students about the topic. One idea per line, no preamble.',
  titles: 'Give a numbered list of 6 strong article/post titles about the topic. One title per line, no preamble.',
  outline: 'Write a practical article outline (headings + one-line guidance each) for the topic, IRAC-friendly for law students.',
  summary: 'Summarise the text in at most 3 sentences, then add a line starting "Key themes:" with 3 short themes.',
  hashtags: 'Reply with only hashtags (PascalCase, prefixed with #), space-separated, max 8, relevant to the text.',
  bio: 'Write a warm, professional social-profile bio (max 55 words) from the details given. Return ONLY the bio.',
  explain: 'Explain the legal topic in plain English for a law student: the rule, why it exists, one example, one exam trap. Max 180 words.',
  draft: 'Draft a complete social post from the topic/instruction, ready to publish. Max 120 words unless the instruction says otherwise.',
  reply: 'Draft a helpful, respectful reply/comment to the given post. Max 60 words. Return ONLY the reply.',
};

async function callEngine(env: AIRouterEnv, userPrompt: string): Promise<string> {
  const base = (env.AI_BASE_URL?.trim() || 'https://new-engine.victorioustechaistudio.workers.dev/v1').replace(/\/+$/, '');
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    signal: AbortSignal.timeout(45_000),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.AI_API_KEY!.trim()}` },
    body: JSON.stringify({
      model: env.AI_DEFAULT_MODEL?.trim() || 'auto',
      temperature: 0.45,
      max_tokens: 1600,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  if (!res.ok) throw new Error(`AI engine answered ${res.status}`);
  const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const raw = json.choices?.[0]?.message?.content ?? '';
  const text = raw.replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '').replace(/```(?:\w+)?/g, '').trim();
  if (!text) throw new Error('AI engine returned an empty answer');
  return text;
}

function localResult(req: SocialAiRequest): Omit<SocialAiResponse, 'mode' | 'action'> {
  const text = sanitizeUntrustedText(req.text ?? '', 6000);
  const topic = sanitizeUntrustedText(req.topic ?? text, 300);
  switch (req.action) {
    case 'grammar': {
      const fixed = fixGrammarLocal(text);
      return { text: fixed.text, items: [], changes: fixed.changes };
    }
    case 'improve': return { text: improveLocal(text), items: [], changes: [] };
    case 'shorten': return { text: shortenLocal(text), items: [], changes: [] };
    case 'expand': return { text: expandLocal(text), items: [], changes: [] };
    case 'ideas': { const items = generateIdeasLocal(topic); return { text: items.map((x, i) => `${i + 1}. ${x}`).join('\n'), items, changes: [] }; }
    case 'titles': { const items = generateTitlesLocal(topic); return { text: items.map((x, i) => `${i + 1}. ${x}`).join('\n'), items, changes: [] }; }
    case 'outline': return { text: generateOutlineLocal(topic), items: [], changes: [] };
    case 'summary': return { text: summarizeLocal(text), items: suggestHashtags(text, 3), changes: [] };
    case 'hashtags': { const items = suggestHashtags(topic || text); return { text: items.join(' '), items, changes: [] }; }
    case 'bio': return { text: writeBioLocal(parseBioParts(topic)), items: [], changes: [] };
    case 'explain': return { text: explainLocal(topic), items: [], changes: [] };
    case 'draft': return { text: draftPostLocal(topic, req.tone), items: [], changes: [] };
    case 'reply': return { text: `Great point — I agree, especially on how this plays out in Nigerian practice. The strongest way to test it is against a leading authority and one problem question. I will post my IRAC attempt shortly; a critique would be very welcome.`, items: [], changes: [] };
    default: return { text: '', items: [], changes: [] };
  }
}

// The bio action accepts "name | role | institution | interests".
interface BioParts { name?: string; role?: string; institution?: string; interests?: string }
function parseBioParts(rawInput: string): BioParts {
  if (!rawInput.includes('|')) return { interests: rawInput };
  const [name = '', role = '', institution = '', interests = ''] = rawInput.split('|').map((s) => s.trim());
  return { name, role, institution, interests };
}

export async function runSocialAi(env: AIRouterEnv, req: SocialAiRequest): Promise<SocialAiResponse> {
  const text = sanitizeUntrustedText(req.text ?? '', 6000);
  const topic = sanitizeUntrustedText(req.topic ?? '', 500);
  if (!text && !topic) {
    return { action: req.action, text: 'Tell the AI what to work on — a draft to fix, or a topic for ideas.', items: [], changes: [], mode: 'local' };
  }
  if (env.AI_API_KEY?.trim()) {
    try {
      const instruction = ACTION_INSTRUCTIONS[req.action];
      const userPrompt = [
        `Task (${req.action}): ${instruction}`,
        req.tone ? `Tone: ${req.tone}` : '',
        topic ? `Topic / details:\n${topic}` : '',
        text ? `Text:\n${text}` : '',
      ].filter(Boolean).join('\n\n');
      const aiText = await callEngine(env, userPrompt);
      const items = (req.action === 'ideas' || req.action === 'titles')
        ? aiText.split('\n').map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean).slice(0, 8)
        : req.action === 'hashtags'
          ? (aiText.match(/#[\p{L}\p{N}_]+/gu) ?? []).slice(0, 8)
          : [];
      const changes = req.action === 'grammar' && aiText !== text ? ['AI corrected grammar and clarity'] : [];
      return { action: req.action, text: aiText, items, changes, mode: 'ai' };
    } catch (err) {
      console.error('Social AI engine failed, using local helpers:', err instanceof Error ? err.message : err);
    }
  }
  const local = localResultFor(req, text, topic);
  return { action: req.action, ...local, mode: 'local' };
}

function localResultFor(req: SocialAiRequest, text: string, topic: string): Omit<SocialAiResponse, 'mode' | 'action'> {
  if (req.action === 'bio') {
    const bioText = topic || text;
    const parts = parseBioParts(bioText);
    return { text: writeBioLocal(parts), items: [], changes: [] };
  }
  return localResult({ ...req, text, topic });
}
