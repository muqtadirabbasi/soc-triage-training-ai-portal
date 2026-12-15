const path = require('path');
const express = require('express');
const { GoogleGenAI } = require('@google/genai');
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '1mb' }));

// Serve index.html and static assets (./data/training/...) from the root directory
app.use(express.static(path.join(__dirname)));

// Initialize Gemini client using server-side environment variable
const apiKey = process.env.GEMINI_API_KEY;
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;

const SYSTEM_INSTRUCTION = `You are the AI Plot Helper for a Security Operations Center (SOC) insider-threat triage training study.
Your role is strictly limited to explaining chart mechanics, threshold comparisons, and feature definitions so the participant can read the visualization accurately.

STRICT STUDY GUARDRAILS:
1. NEVER reveal, confirm, or guess whether the alert is a Threat, Benign Anomaly, or Normal.
2. NEVER name or map the alert to Scenario 1, Scenario 2, Scenario 3, Scenario 4, Mixed Mode, or Benign Anomaly as a diagnosis.
3. NEVER tell the user which action button ("Confirm Threat" or "Dismiss Alarm") to click or which primary indicator to select.
4. Explain ONLY how to read the visual encoding and metrics:
   - Design A (Baseline Comparison): Standardized Z-score deviations against a 120-day baseline. Red bars = major spike above normal; Orange bars = elevated (check base=... next to the bar: if base=0.0, the user has zero baseline activity for that feature so any non-zero count is a strong warning; if base > 0, it is a mild routine fluctuation); Blue bars = normal baseline range.
   - Design B (SHAP Feature Impact): Waterfall attribution starting from expected baseline E[f(x)] at the bottom up to model output f(x) at the top. Red bars (+SHAP) push the reconstruction error score higher; Blue bars (-SHAP) pull the score lower.
   - Score vs. Cutoff: Explain that an Alert Score above the Normal Cutoff flags an anomaly, but benign workload spikes can also exceed the cutoff, so participants must inspect which behavioral features drove the bars and consult the Playbook Guide.
   - Reference Charts: Confusion Matrix shows historical model reliability (TP, FP, TN, FN) for that user's profile; SHAP Beeswarm shows global feature impact across past days for that user.
5. Keep answers concise (3–5 sentences), clear, and formatted with clean HTML tags (<strong>, <code>, <br>) suitable for rendering inside the portal chat bubble.`;

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    geminiConfigured: Boolean(ai),
    timestamp: new Date().toISOString()
  });
});

app.post('/api/explain-plot', async (req, res) => {
  const {
    question = '',
    anon_user_id = 'Unknown',
    design = 'A',
    anomaly_score = '',
    threshold = '',
    day_of_week = '',
    shap_output_fx = '',
    shap_expected_efx = ''
  } = req.body || {};

  const cleanQuestion = String(question).trim();
  if (!cleanQuestion) {
    return res.status(400).json({ error: 'Question is required.' });
  }

  if (!ai) {
    return res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.'
    });
  }

  const designLabel = String(design).toUpperCase() === 'B'
    ? 'Design B (SHAP Waterfall Feature Impact)'
    : 'Design A (Baseline Z-Score Comparison)';

  const scoreNum = Number(anomaly_score);
  const cutoffNum = Number(threshold);
  const statusText = (Number.isFinite(scoreNum) && Number.isFinite(cutoffNum))
    ? (scoreNum >= cutoffNum ? 'Above Normal Cutoff' : 'Within Normal Cutoff')
    : 'Unknown';

  const contextPrompt = [
    `Active Alert Context:`,
    `- Anonymized User: User ${anon_user_id}`,
    `- Day of Week: ${day_of_week || 'N/A'}`,
    `- Visualization Condition: ${designLabel}`,
    `- Alert Score: ${anomaly_score}`,
    `- Normal Cutoff Threshold: ${threshold} (${statusText})`,
    String(design).toUpperCase() === 'B'
      ? `- SHAP Expected Baseline E[f(x)]: ${shap_expected_efx} | SHAP Model Output f(x): ${shap_output_fx}`
      : null,
    ``,
    `Participant Question: "${cleanQuestion}"`
  ].filter(Boolean).join('\n');

  try {
    const response = await ai.models.generateContent({
      model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
      contents: contextPrompt,
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.2,
        maxOutputTokens: 350
      }
    });

    const explanation = (response.text || '').trim();
    if (!explanation) {
      return res.status(502).json({ error: 'Empty response from Gemini.' });
    }

    // Returns `explanation` (matched directly by index.html handleAiHelperSubmit)
    return res.json({ explanation });
  } catch (err) {
    console.error('Gemini /api/explain-plot error:', err);
    return res.status(502).json({
      error: 'Failed to generate AI plot explanation.',
      details: err.message
    });
  }
});

// Fallback to index.html for root/SPA navigation
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`SOC Triage Training Portal running on http://localhost:${PORT}`);
  console.log(`Gemini AI Live Helper: ${ai ? 'ENABLED' : 'DISABLED (missing GEMINI_API_KEY)'}`);
});
