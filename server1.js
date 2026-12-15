const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';

// Must be registered before static middleware and route handlers
app.use(express.json({ limit: '25mb' }));
app.use(express.static(path.join(__dirname)));

app.post('/api/explain-plot', async (req, res) => {
  if (!GEMINI_API_KEY) {
    return res.status(503).json({ error: 'GEMINI_API_KEY not configured on server.' });
  }

  try {
    const {
      design,
      dayOfWeek,
      anomalyScore,
      threshold,
      shapFx,
      shapEfx,
      userQuestion,
      imageBase64,
      mimeType
    } = req.body || {};

    const systemInstruction = [
      'You are a SOC Visualization Reading Assistant for a human-subject training session.',
      'You can see the attached behavioral explanation plot (either a Design A Z-score horizontal bar chart or a Design B SHAP waterfall plot).',
      'Your ONLY job is to help the analyst read the visual elements, feature names, bar lengths/directions, and numbers shown in the attached plot.',
      'STRICT RULES:',
      '1. NEVER recommend whether to classify the alert as Threat or Benign.',
      '2. NEVER name or guess the attack scenario (S1-S4) or ground-truth label.',
      '3. Reference specific visible feature bars/arrows and values from the plot to answer the user question concisely (3-5 bullet points max).',
      '4. Output clean plain text without LaTeX dollar signs or backslash commands.'
    ].join('\n');

    const contextSummary = design === 'A'
      ? `Current View: Design A (Z-Score Deviation Bar Plot). Day: ${dayOfWeek}. Reconstruction Score: ${anomalyScore}, MAD Cutoff: ${threshold}. Red bars (>= +2.0 sigma) indicate strong spikes above the 96-day baseline; orange (0 to +2.0 sigma) mild elevation; blue (<= 0 sigma) normal/below baseline.`
      : `Current View: Design B (SHAP Waterfall Plot). Day: ${dayOfWeek}. Expected Baseline E[f(X)]: ${shapEfx}, Output f(x): ${shapFx}, AE Score: ${anomalyScore}, MAD Cutoff: ${threshold}. Red arrows (+phi) push prediction toward Threat; blue arrows (-phi) push toward Benign; f(x) >= 0.50 indicates surrogate flagging.`;

    const userParts = [];
    if (imageBase64) {
      userParts.push({
        inlineData: {
          mimeType: mimeType || 'image/png',
          data: imageBase64
        }
      });
    }
    userParts.push({
      text: `${contextSummary}\n\nAnalyst Question: ${userQuestion || 'How should I read the top features in this chart?'}`
    });

    const apiResp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: userParts }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 400 }
        })
      }
    );

    if (!apiResp.ok) {
      const errText = await apiResp.text();
      return res.status(apiResp.status).json({ error: errText });
    }

    const data = await apiResp.json();
    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No explanation returned.';
    return res.json({ reply });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Server error' });
  }
});

app.get('*', (req, res) => {
  if (req.path.startsWith('/data/') || req.path.startsWith('/api/')) {
    return res.status(404).json({ error: `Not found: ${req.path}` });
  }
  return res.sendFile(path.join(__dirname, 'index.html'));
});

app.use((err, req, res, next) => {
  console.error('Express error:', err.status || 500, err.type || '', err.message);
  if (err.status === 413 || err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload too large for Express body parser.' });
  }
  return res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

app.listen(PORT, () => {
  console.log(`SOC Triage Training Portal running at http://localhost:${PORT}`);
});
