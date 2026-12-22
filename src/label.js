import { MARKETING, SUPPLY } from './filters.js';

// The label comes from the title, never from the AI's track/family fields. AI wins over everything.
const STRONG_AI = /(\bai\b|a\.i\.|artificial intelligence|machine learning|\bllm\b|gpt|copilot|chatbot)/i;
const SYSTEMS = /(automation|workflow|integration|implementation|onboarding|solutions?|systems|gtm|revenue|crm|operations|customer success)/i;

export function labelFor(job) {
  const t = job.title || '';
  if (STRONG_AI.test(t)) return 'AI / automation';
  if (MARKETING.test(t)) return 'Marketing';
  if (SUPPLY.test(t)) return 'Supply chain';
  if (SYSTEMS.test(t)) return 'Systems / ops';
  return 'Other';
}
