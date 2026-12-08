import { GoogleGenerativeAI } from "@google/generative-ai";

const DEFAULT_GEMINI_MODELS = [
  { name: "gemini-3.5-flash", disableThinking: true },
  { name: "gemini-3.5-flash-lite", disableThinking: false },
  { name: "gemini-3.6-flash", disableThinking: true },
  { name: "gemini-3.8-flash", disableThinking: false },
];

const DEFAULT_OPENROUTER_MODELS = [
  "nvidia/nemotron-3.5-lightning:free",
  "google/gemma-4-26b-a4b-it:free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3.5-super-vl:free",
];

function extractJson(text) {
  if (!text || typeof text !== "string") {
    throw new Error("Empty AI response");
  }
  const cleaned = text.replace(/```json\s*|```\s*/gi, "").trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const objStart = cleaned.indexOf("{");
    const arrStart = cleaned.indexOf("[");
    let start = -1;
    let end = -1;

    if (arrStart !== -1 && (objStart === -1 || arrStart < objStart)) {
      start = arrStart;
      end = cleaned.lastIndexOf("]");
    } else if (objStart !== -1) {
      start = objStart;
      end = cleaned.lastIndexOf("}");
    }

    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("AI returned invalid JSON format");
  }
}

class AIService {
  async _callGemini({ prompt, systemPrompt, maxTokens, jsonMode, validate }) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY is not configured");
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const models = process.env.GEMINI_MODEL
      ? [
          { name: process.env.GEMINI_MODEL, disableThinking: false },
          ...DEFAULT_GEMINI_MODELS.filter((m) => m.name !== process.env.GEMINI_MODEL),
        ]
      : DEFAULT_GEMINI_MODELS;

    const errors = [];
    for (const { name: modelName, disableThinking } of models) {
      try {
        const generationConfig = {
          maxOutputTokens: Math.max(maxTokens || 1000, 2048),
        };
        if (disableThinking) {
          generationConfig.thinkingConfig = { thinkingBudget: 0 };
        }
        if (jsonMode) {
          generationConfig.responseMimeType = "application/json";
        }

        const modelConfig = {
          model: modelName,
          generationConfig,
        };
        if (systemPrompt) {
          modelConfig.systemInstruction = systemPrompt;
        }

        const model = genAI.getGenerativeModel(modelConfig);
        const result = await model.generateContent(prompt);
        const text = result?.response?.text?.()?.trim();
        if (text) {
          if (validate) {
            return validate(text);
          }
          return text;
        }
        errors.push(`${modelName}: empty response`);
      } catch (err) {
        errors.push(`${modelName}: ${err.message}`);
      }
    }

    throw new Error(`Gemini API failed (${errors.join(" | ")})`);
  }

  async _callOpenRouter({ prompt, systemPrompt, maxTokens, validate }) {
    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      throw new Error("OPENROUTER_API_KEY is not configured");
    }

    const models = process.env.OPENROUTER_MODEL
      ? [process.env.OPENROUTER_MODEL, ...DEFAULT_OPENROUTER_MODELS.filter((m) => m !== process.env.OPENROUTER_MODEL)]
      : DEFAULT_OPENROUTER_MODELS;

    const messages = [];
    if (systemPrompt) {
      messages.push({ role: "system", content: systemPrompt });
    }
    messages.push({ role: "user", content: prompt });

    // Free reasoning models spend tokens on thinking before content, so ensure enough headroom.
    const effectiveMaxTokens = Math.max(maxTokens || 1000, 2048);
    const errors = [];

    for (const model of models) {
      try {
        const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${apiKey}`,
            "HTTP-Referer": process.env.FRONTEND_URL || "http://localhost:5000",
            "X-Title": "NexaLearn AI Assistant",
          },
          body: JSON.stringify({
            model,
            messages,
            max_tokens: effectiveMaxTokens,
          }),
        });

        const rawText = await response.text();
        let data;
        try {
          data = JSON.parse(rawText);
        } catch {
          errors.push(`${model}: HTTP ${response.status} non-JSON response`);
          continue;
        }

        if (!response.ok || data?.error) {
          const msg = data?.error?.message || `HTTP ${response.status}`;
          errors.push(`${model}: ${msg}`);
          continue;
        }

        const content = data?.choices?.[0]?.message?.content?.trim();
        if (content) {
          if (validate) {
            return validate(content);
          }
          return content;
        }
        errors.push(`${model}: empty content`);
      } catch (err) {
        errors.push(`${model}: ${err.message}`);
      }
    }

    throw new Error(`OpenRouter API failed (${errors.join(" | ")})`);
  }

  async _runWithFallback({ prompt, systemPrompt = "", maxTokens = 1000, jsonMode = false, validate = null }) {
    if (!process.env.GEMINI_API_KEY && !process.env.OPENROUTER_API_KEY) {
      throw new Error("No AI API key configured. Set GEMINI_API_KEY or OPENROUTER_API_KEY in server/.env");
    }

    const errors = [];

    if (process.env.GEMINI_API_KEY) {
      try {
        return await this._callGemini({ prompt, systemPrompt, maxTokens, jsonMode, validate });
      } catch (err) {
        console.warn("Gemini provider failed, attempting fallback:", err.message);
        errors.push(err.message);
      }
    }

    if (process.env.OPENROUTER_API_KEY) {
      try {
        return await this._callOpenRouter({ prompt, systemPrompt, maxTokens, validate });
      } catch (err) {
        console.warn("OpenRouter provider failed:", err.message);
        errors.push(err.message);
      }
    }

    throw new Error(errors.join(" ; "));
  }

  async generateText({ prompt, systemPrompt = "", maxTokens = 1000, jsonMode = false }) {
    return this._runWithFallback({ prompt, systemPrompt, maxTokens, jsonMode });
  }

  async generateJSON({ prompt, systemPrompt = "", maxTokens = 1200 }) {
    return this._runWithFallback({
      prompt,
      systemPrompt,
      maxTokens,
      jsonMode: true,
      validate: extractJson,
    });
  }
}

export default new AIService();
