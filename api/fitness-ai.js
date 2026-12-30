// Vercel serverless function: Claude food estimates and coaching for the
// Fitness owner. ANTHROPIC_API_KEY stays server-side.

import { verifyRequest } from "./_auth.js";
import { anthropicCaller, createFitnessAiHandler } from "./_fitness-ai.js";

export default createFitnessAiHandler({
  verify: verifyRequest,
  claude: anthropicCaller(() => process.env.ANTHROPIC_API_KEY),
});
