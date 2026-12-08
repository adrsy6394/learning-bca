import aiService from "../services/aiService.js";

class AIController {
  static async explain(req, res) {
    const { selectedSubject, selectedTopic, customTopic, language } = req.body;

    // 🧠 Final topic decide karte hain
    const topic = customTopic || selectedTopic;

    // ✅ Validation
    if (!topic) {
      return res.status(400).json({
        success: false,
        message: "Topic is required",
      });
    }

    try {
      const reply = await aiService.generateText({
        systemPrompt: "You are a helpful academic AI tutor. Explain clearly and in simple language.",
        prompt: `
Subject: ${selectedSubject || "General"}
Topic: ${topic}
Language: ${language || "English"}

Explain in simple student-friendly language.
Add real-world examples if possible.
Use bullet points where helpful.
        `.trim(),
        maxTokens: 900,
      });

      return res.status(200).json({
        success: true,
        reply,
      });
    } catch (error) {
      console.error("AI Explain Error 👉", error);

      return res.status(500).json({
        success: false,
        message: error.message,
      });
    }
  }
}

export default AIController;
